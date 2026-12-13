import type { Me } from "@pcp/shared";
import { ApiError, problemOf } from "../api/client";

/** What the login screen can say went wrong; each has a translated message. */
export type LoginError =
  | "invalidCredentials"
  | "noFactor"
  | "wrongCode"
  | "notTechnician"
  | "rateLimited"
  | "offline"
  | "timeout"
  | "server"
  | "unknown";

type AuthErrorLike = { name?: string; code?: string; status?: number; message?: string };

/** The part of supabase.auth the login uses (injected, so it can be tested in Node). */
export type LoginAuth = {
  signInWithPassword(credentials: {
    email: string;
    password: string;
  }): Promise<{ error: AuthErrorLike | null }>;
  mfa: {
    listFactors(): Promise<{
      data: { totp: { id: string }[] } | null;
      error: AuthErrorLike | null;
    }>;
    challengeAndVerify(params: {
      factorId: string;
      code: string;
    }): Promise<{ error: AuthErrorLike | null }>;
  };
  signOut(options?: { scope?: "global" | "local" | "others" }): Promise<unknown>;
};

export type LoginStep<T> = { ok: true; value: T } | { ok: false; error: LoginError };

function classify(error: AuthErrorLike): LoginError {
  // supabase-js uses AuthRetryableFetchError for a failed fetch (status 0) and for 502-504.
  if (error.name === "AuthRetryableFetchError" && (error.status ?? 0) >= 500) return "server";
  if (error.name === "AuthRetryableFetchError" || error.status === 0) return "offline";
  if (error.status === 429 || error.code === "over_request_rate_limit") return "rateLimited";
  if (error.code === "invalid_credentials") return "invalidCredentials";
  if (error.code === "mfa_verification_failed" || error.code === "mfa_challenge_expired") {
    return "wrongCode";
  }
  return "unknown";
}

const fail = <T>(error: LoginError): LoginStep<T> => ({ ok: false, error });

/**
 * Step 1: email and password. Returns the TOTP factor to verify in step 2. A technician who
 * has not set up two-factor login on the web yet cannot go on: the session is dropped and the
 * screen says where to set it up (decided 2026-12-09: enrollment on the web only).
 */
export async function signInWithPassword(
  auth: LoginAuth,
  email: string,
  password: string,
): Promise<LoginStep<{ factorId: string }>> {
  const signedIn = await auth.signInWithPassword({ email: email.trim(), password });
  if (signedIn.error) return fail(classify(signedIn.error));

  const factors = await auth.mfa.listFactors();
  if (factors.error) {
    await auth.signOut({ scope: "local" });
    return fail(classify(factors.error));
  }
  const factor = factors.data?.totp[0];
  if (!factor) {
    await auth.signOut({ scope: "local" });
    return fail("noFactor");
  }
  return { ok: true, value: { factorId: factor.id } };
}

/**
 * Step 2: the six-digit code. On success the session is aal2; then the profile decides: only
 * technicians use the field app. A wrong code keeps the step-1 session so the user can retry.
 */
export async function verifyCode(
  auth: LoginAuth,
  factorId: string,
  code: string,
  loadMe: () => Promise<Me>,
): Promise<LoginStep<Me>> {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return fail("wrongCode");

  const verified = await auth.mfa.challengeAndVerify({ factorId, code: digits });
  if (verified.error) return fail(classify(verified.error));

  let me: Me;
  try {
    me = await loadMe();
  } catch (error) {
    // Only a request that never reached the server is "no internet". A timeout or server
    // trouble is said as such, and like offline keeps the session for another try; anything
    // else (a refusal, a malformed response, a bug) drops it.
    if (error instanceof ApiError && error.retryable) {
      if (error.kind === "timeout") return fail("timeout");
      return fail(problemOf(error) === "server" ? "server" : "offline");
    }
    await auth.signOut({ scope: "local" });
    return fail("unknown");
  }
  if (me.role !== "technician" || !me.tenantId) {
    await auth.signOut({ scope: "local" });
    return fail("notTechnician");
  }
  return { ok: true, value: me };
}
