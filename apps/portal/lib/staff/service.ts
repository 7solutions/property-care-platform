import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  canSendInvite,
  staffInputSchema,
  staffRoleChangeSchema,
  type StaffRole,
  type StaffStatus,
} from "@pcp/shared";
import { z } from "zod";
import { canAct, type Session } from "@/lib/auth/access";
import { staffAuthAdmin, type StaffAuthAdmin } from "./auth-admin";

// Staff management (docs/fsd.md §3, AP-112; decided 2026-12-08). Every database step runs with the
// admin's own token, so RLS and the staff functions decide (admins at aal2, own tenant only). The
// service role is used only for the account calls in ./auth-admin.ts, after those steps pass.

export type StaffRow = {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  lastSignInAt: string | null;
};

export type StaffCaller = {
  supabase: Pick<SupabaseClient, "rpc">;
  session: Session | null;
  /** Injected in tests; the service-role account helper otherwise. */
  auth?: StaffAuthAdmin;
  /** Where invite links land (PORTAL_URL); needed only to send an invite. */
  portalUrl?: string | null;
};

export type StaffErrorCode =
  | "notAllowed"
  | "invalid"
  | "emailInUse"
  | "notFound"
  | "self"
  | "openOrders"
  | "lastAdmin"
  | "notInvitable"
  | "passwordLinkNotNeeded"
  | "tooSoon"
  | "unavailable";

export class StaffError extends Error {
  constructor(
    readonly code: StaffErrorCode,
    readonly openOrders?: number,
    readonly fields?: Record<string, string>,
  ) {
    super(code);
    this.name = "StaffError";
  }
}

type DbError = { code?: string; message: string; details?: string | null };

function fromDbError(error: DbError): StaffError {
  if (error.code === "42501") {
    if (error.message.includes("last active admin")) return new StaffError("lastAdmin");
    if (error.message.startsWith("You cannot")) return new StaffError("self");
    // The account behind the email is not a fresh invite account: it belongs to someone.
    if (error.message.includes("cannot get a staff profile")) return new StaffError("emailInUse");
    return new StaffError("notAllowed");
  }
  if (error.code === "P0002") return new StaffError("notFound");
  if (error.code === "55000" && error.message.includes("does not need a password link")) {
    return new StaffError("passwordLinkNotNeeded");
  }
  if (error.code === "55000" && error.message.includes("open work orders")) {
    const detail = z.object({ openOrders: z.number().int() }).safeParse(safeJson(error.details));
    return new StaffError("openOrders", detail.success ? detail.data.openOrders : undefined);
  }
  if (error.code === "22023") return new StaffError("invalid");
  console.error("Staff step failed", error.code ?? "", error.message);
  return new StaffError("unavailable");
}

function safeJson(text: string | null | undefined): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function requireAdmin(caller: StaffCaller): Session {
  if (!canAct(caller.session, "staff.manage")) throw new StaffError("notAllowed");
  return caller.session;
}

const inviteRedirect = (portalUrl: string) => new URL("/auth/confirm", portalUrl).toString();

function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    fields[key] ??= issue.message;
  }
  return fields;
}

type ListRow = {
  id: string;
  full_name: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  last_sign_in_at: string | null;
};

/** Staff of the admin's tenant (public.staff_list returns nothing to anyone else). */
export async function listStaff(caller: StaffCaller): Promise<StaffRow[]> {
  const { data, error } = await caller.supabase.rpc("staff_list");
  if (error) throw fromDbError(error);
  return ((data ?? []) as ListRow[]).map((row) => ({
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    status: row.status,
    lastSignInAt: row.last_sign_in_at,
  }));
}

/**
 * Invite a staff member. The account is created without a password, then the profile is attached
 * with the admin's token (create_staff_profile accepts only that fresh account, in the admin's
 * tenant), and only then is the invite email sent, so no email goes out for a profile that failed.
 * Technicians get no invite until technician access is switched on with the field app.
 */
export async function inviteStaff(
  caller: StaffCaller,
  raw: unknown,
): Promise<{ id: string; status: StaffStatus; inviteFailed?: true }> {
  requireAdmin(caller);
  const parsed = staffInputSchema.safeParse(raw);
  if (!parsed.success) throw new StaffError("invalid", undefined, fieldErrors(parsed.error));
  const { fullName, email, role } = parsed.data;
  const auth = caller.auth ?? staffAuthAdmin();

  const used = await caller.supabase.rpc("staff_email_in_use", { p_email: email });
  if (used.error) throw fromDbError(used.error);
  if (used.data === true) throw new StaffError("emailInUse");

  const account = await auth.createWithoutPassword(email);
  if ("error" in account) {
    throw new StaffError(account.error === "emailTaken" ? "emailInUse" : "unavailable");
  }

  const profile = await caller.supabase.rpc("create_staff_profile", {
    p_user_id: account.id,
    p_full_name: fullName,
    p_email: email,
    p_role: role,
  });
  if (profile.error) {
    await auth.deleteUser(account.id);
    throw fromDbError(profile.error);
  }

  if (role === "technician") return { id: account.id, status: "no_access" };
  if (!caller.portalUrl) {
    console.error("PORTAL_URL is not set: the invite was not sent");
    return { id: account.id, status: "no_access", inviteFailed: true };
  }
  const sent = await auth.invite(email, inviteRedirect(caller.portalUrl));
  if ("error" in sent) return { id: account.id, status: "no_access", inviteFailed: true };
  return { id: account.id, status: "invited" };
}

export async function changeStaffRole(caller: StaffCaller, raw: unknown): Promise<void> {
  requireAdmin(caller);
  const parsed = staffRoleChangeSchema.safeParse(raw);
  if (!parsed.success) throw new StaffError("invalid");
  const { error } = await caller.supabase.rpc("change_staff_role", {
    p_id: parsed.data.id,
    p_role: parsed.data.role,
  });
  if (error) throw fromDbError(error);
}

/**
 * Remove a staff member: soft delete with the admin's token (access ends at once, because the RLS
 * helpers read the profile), then ban the account so no session can be refreshed and no new login
 * works. If the ban fails, the removal stands and the admin is told.
 */
export async function removeStaff(caller: StaffCaller, id: string): Promise<{ banned: boolean }> {
  requireAdmin(caller);
  const target = z.uuid().safeParse(id);
  if (!target.success) throw new StaffError("invalid");
  const { error } = await caller.supabase.rpc("remove_staff", { p_id: target.data });
  if (error) throw fromDbError(error);
  return { banned: await (caller.auth ?? staffAuthAdmin()).ban(target.data) };
}

/** Send (again) the invite of an admin or dispatcher of the admin's tenant who has not signed in. */
export async function resendInvite(caller: StaffCaller, id: string): Promise<void> {
  requireAdmin(caller);
  const row = (await listStaff(caller)).find((member) => member.id === id);
  if (!row) throw new StaffError("notFound");
  if (!canSendInvite(row)) throw new StaffError("notInvitable");
  if (!caller.portalUrl) {
    console.error("PORTAL_URL is not set: the invite was not sent");
    throw new StaffError("unavailable");
  }
  const sent = await (caller.auth ?? staffAuthAdmin()).invite(
    row.email,
    inviteRedirect(caller.portalUrl),
  );
  if ("error" in sent) throw new StaffError("unavailable");
}

/** Staff of the admin's tenant who opened the invite link but never set a password. */
export async function listNeedingPassword(caller: StaffCaller): Promise<Set<string>> {
  if (!canAct(caller.session, "staff.manage")) return new Set();
  const { data, error } = await caller.supabase.rpc("staff_needing_password");
  if (error) throw fromDbError(error);
  return new Set(((data ?? []) as { id: string }[]).map((row) => row.id));
}

/**
 * A link to choose a password, for someone who opened the invite link but never set one (Supabase
 * refuses a new invite then). public.request_password_link checks with the admin's token that the
 * person is staff of the admin's tenant who needs it, writes audit_log and returns the account's
 * email; only then is the recovery email sent. Its link lands on /auth/confirm, then
 * /login/set-password, then two-factor enrollment.
 */
export async function sendPasswordLink(caller: StaffCaller, id: string): Promise<void> {
  requireAdmin(caller);
  const target = z.uuid().safeParse(id);
  if (!target.success) throw new StaffError("invalid");
  if (!caller.portalUrl) {
    console.error("PORTAL_URL is not set: the password link was not sent");
    throw new StaffError("unavailable");
  }
  const { data, error } = await caller.supabase.rpc("request_password_link", {
    p_id: target.data,
  });
  if (error) throw fromDbError(error);
  const sent = await (caller.auth ?? staffAuthAdmin()).sendPasswordLink(
    String(data),
    inviteRedirect(caller.portalUrl),
  );
  if ("error" in sent) throw new StaffError(sent.error === "tooSoon" ? "tooSoon" : "unavailable");
}
