import { z } from "zod";
import { blankToUndefined, email, requiredText } from "./fields";
import { staffRoles } from "./roles";

/**
 * Staff management (docs/fsd.md §3, AP-112; decided 2026-12-08). Admins invite staff of their own
 * tenant; the tenant always comes from the admin's session on the server, never from the client,
 * so these schemas have no tenant field (unknown fields are dropped).
 */
export const staffInputSchema = z.object({
  fullName: requiredText(200),
  email: z.preprocess(
    blankToUndefined,
    z.string({ error: "required" }).trim().toLowerCase().pipe(email),
  ),
  role: z.enum(staffRoles, { error: "invalid" }),
});
export type StaffInput = z.output<typeof staffInputSchema>;

export const staffRoleChangeSchema = z.object({
  id: z.uuid(),
  role: z.enum(staffRoles, { error: "invalid" }),
});

/**
 * As public.staff_list() reports it (migration 0021, decided 2026-12-08):
 * - active: password set and a verified TOTP factor;
 * - invited: invite sent or link opened, setup not finished;
 * - no_access: no invite and never signed in;
 * - removed.
 */
export const staffStatuses = ["active", "invited", "no_access", "removed"] as const;
export type StaffStatus = (typeof staffStatuses)[number];

/**
 * An invite can be (re)sent to staff who are invited or not yet invited and have never signed
 * in. Once the link was opened Supabase refuses an invite to the account. Technicians are invited
 * like office staff since technician access is on (migration 0027): they set a password and
 * two-factor login on the web, then use the field app.
 */
export function canSendInvite(member: {
  role: (typeof staffRoles)[number];
  status: StaffStatus;
  lastSignInAt: string | null;
}): boolean {
  return (
    (member.status === "invited" || member.status === "no_access") && member.lastSignInAt === null
  );
}
