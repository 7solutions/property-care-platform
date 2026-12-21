import "server-only";
import {
  canonicalJson,
  passwordChangeBodySchema,
  profileUpdateBodySchema,
  type Me,
} from "@pcp/shared";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/env";
import { idempotencyKey, sha256, withIdempotencyKey } from "@/lib/reports/commands";
import { parseBody, readJson } from "@/lib/reports/api";
import { ReportError, fromDbError } from "@/lib/reports/errors";
import type { ReportCaller } from "@/lib/reports/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMe } from "./api";

// The technician's own profile and password (decided 2026-12-17, migration 0034).
//
// PATCH /api/v1/me changes the fields given through public.update_my_profile with the caller's
// own token (the database validates, audits name and phone, and never touches role, tenant,
// e-mail or removal) and answers with the whole profile.
//
// POST /api/v1/me/password checks the current password with Supabase Auth (a throwaway session
// that is closed at once), sets the new one as the caller's own session (Supabase Auth then
// ends the user's other sessions) and signs them out once more explicitly; this device stays
// signed in. (The admin API would end this session too.) At most 5 failed attempts in 15 minutes, kept
// by public.password_change_allowed / record_password_change (service role); a change is
// audited. The Idempotency-Key's request hash for this endpoint covers no password, not even
// hashed: a repeated key with the same user counts as the same request.

/** PATCH /api/v1/me */
export async function updateMe(caller: ReportCaller, request: Request): Promise<Me> {
  const key = idempotencyKey(request);
  const body = parseBody(await readJson(request), profileUpdateBodySchema);
  const write = async () => {
    const changes: Record<string, unknown> = {};
    if (body.fullName !== undefined) changes.full_name = body.fullName;
    if (body.phone !== undefined) changes.phone = body.phone;
    if (body.appLanguage !== undefined) changes.app_language = body.appLanguage;
    if (body.pushEnabled !== undefined) changes.push_enabled = body.pushEnabled;
    const { error } = await caller.supabase.rpc("update_my_profile", { p_changes: changes });
    if (error) throw fromDbError("Profile update failed", error);
    return getMe(caller);
  };
  if (key === null) return write();
  return (await withIdempotencyKey(
    caller,
    key,
    { method: "PATCH", path: "/api/v1/me", bodyHash: sha256(canonicalJson(body)) },
    write,
  )) as Me;
}

/** The account side of a password change, behind an interface for the tests. */
export type PasswordAuth = {
  allowed(userId: string): Promise<boolean>;
  record(userId: string, succeeded: boolean): Promise<void>;
  /** "wrong" only for a wrong password; anything else (rate limit, outage) is "failed". */
  verify(email: string, password: string): Promise<"ok" | "wrong" | "failed">;
  /**
   * Sets the new password as the caller's own session (Supabase Auth then ends the user's other
   * sessions and keeps this one; the admin API would end this one too).
   */
  setPassword(accessToken: string, password: string): Promise<"ok" | "weak" | "failed">;
  /** Ends the other sessions explicitly as well (the step above already should). */
  signOutOthers(accessToken: string): Promise<void>;
};

/** POST /api/v1/me/password, after the caller and the key were read. */
export async function changePassword(
  caller: ReportCaller,
  input: { accessToken: string; email: string | null; body: unknown },
  auth: PasswordAuth,
): Promise<{ changed: true }> {
  const body = parseBody(input.body, passwordChangeBodySchema);
  const userId = caller.session.userId;
  if (!input.email) throw new ReportError("forbidden", "Not allowed");
  if (!(await auth.allowed(userId))) throw new ReportError("rate_limited", "Too many attempts");

  const verified = await auth.verify(input.email, body.currentPassword);
  if (verified === "wrong") {
    await auth.record(userId, false);
    throw new ReportError("invalid", "The current password is wrong");
  }
  if (verified === "failed") throw new ReportError("unavailable", "The service is unavailable");

  const set = await auth.setPassword(input.accessToken, body.newPassword);
  if (set === "weak") throw new ReportError("invalid", "The new password is too weak");
  if (set === "failed") throw new ReportError("unavailable", "The service is unavailable");
  await auth.record(userId, true);
  // Supabase Auth has already ended the other sessions with the password change; this is the
  // explicit second step. A failure here is only logged: the new password stays in place.
  await auth.signOutOthers(input.accessToken).catch((error: unknown) => {
    console.error("Signing out the other sessions failed", error);
  });
  return { changed: true };
}

/** The caller's own access token: the bearer header, or the cookie session's. */
export async function accessTokenOf(request: Request, caller: ReportCaller): Promise<string> {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  if (match) return match[1]!;
  const { data } = await caller.supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ReportError("unauthorized", "Not signed in");
  return token;
}

/** The request handler of POST /api/v1/me/password. */
export async function changePasswordRequest(
  caller: ReportCaller,
  request: Request,
): Promise<{ changed: true }> {
  const key = idempotencyKey(request);
  const body = await readJson(request);
  const accessToken = await accessTokenOf(request, caller);
  const run = async () =>
    changePassword(
      caller,
      { accessToken, email: caller.session.email ?? (await ownEmail(caller)), body },
      supabasePasswordAuth(),
    );
  if (key === null) return run();
  return (await withIdempotencyKey(
    caller,
    key,
    {
      method: "POST",
      path: "/api/v1/me/password",
      bodyHash: sha256(`password-change:${caller.session.userId}`),
    },
    run,
  )) as { changed: true };
}

async function ownEmail(caller: ReportCaller): Promise<string | null> {
  const { data } = await caller.supabase
    .from("profiles")
    .select("email")
    .eq("id", caller.session.userId)
    .maybeSingle<{ email: string | null }>();
  return data?.email ?? null;
}

/** Supabase Auth and the attempts functions, as the service role where needed. */
export function supabasePasswordAuth(): PasswordAuth {
  const admin = () => createAdminClient();
  return {
    async allowed(userId) {
      const { data, error } = await admin().rpc("password_change_allowed", { p_user: userId });
      if (error) throw fromDbError("Password attempts failed", error);
      return data === true;
    },
    async record(userId, succeeded) {
      const { error } = await admin().rpc("record_password_change", {
        p_user: userId,
        p_succeeded: succeeded,
      });
      if (error) throw fromDbError("Password attempt record failed", error);
    },
    async verify(email, password) {
      const { url, anonKey } = supabaseEnv();
      const auth = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }).auth;
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error) {
        if (error.code === "invalid_credentials") return "wrong";
        console.error("Password check failed", error.code ?? "", error.status ?? "");
        return "failed";
      }
      // The check's own session is closed at once (it is not this device's session).
      if (data.session) await auth.signOut({ scope: "local" }).catch(() => undefined);
      return "ok";
    },
    async setPassword(accessToken, password) {
      // PUT /auth/v1/user as the user (supabase-js would need the refresh token for a session).
      const { url, anonKey } = supabaseEnv();
      let response: Response;
      try {
        response = await fetch(`${url}/auth/v1/user`, {
          method: "PUT",
          headers: {
            apikey: anonKey,
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ password }),
          cache: "no-store",
        });
      } catch (error) {
        console.error("Password update failed", error instanceof Error ? error.name : "");
        return "failed";
      }
      if (response.ok) return "ok";
      const code = ((await response.json().catch(() => null)) as { error_code?: string } | null)
        ?.error_code;
      if (code === "weak_password" || code === "same_password") return "weak";
      console.error("Password update failed", code ?? "", response.status);
      return "failed";
    },
    async signOutOthers(accessToken) {
      const { error } = await admin().auth.admin.signOut(accessToken, "others");
      if (error) throw new Error(`${error.code ?? ""} ${error.message}`);
    },
  };
}
