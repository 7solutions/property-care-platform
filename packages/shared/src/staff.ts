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
 * As public.staff_list() reports it: active (has signed in), invited (invite sent, not accepted),
 * no_access (an account without a password and no invite, e.g. a technician before the field
 * app), removed.
 */
export const staffStatuses = ["active", "invited", "no_access", "removed"] as const;
export type StaffStatus = (typeof staffStatuses)[number];
