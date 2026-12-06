/**
 * Roles (docs/fsd.md, section 3).
 *
 * Staff roles live on profiles.role and travel in the access token.
 * Customer roles live on customer_member.role, per customer, and are checked
 * in the database through customer_member, never from token claims.
 * Subcontractors have no account; they act through a signed link.
 */
export const staffRoles = ["admin", "dispatcher", "technician"] as const;
export type StaffRole = (typeof staffRoles)[number];

export const customerRoles = ["owner", "member"] as const;
export type CustomerRole = (typeof customerRoles)[number];

export const userRoles = [...staffRoles, ...customerRoles] as const;
export type UserRole = StaffRole | CustomerRole;

/** Every actor in the permission matrix, including subcontractors (no login). */
export type ActorRole = UserRole | "subcontractor";

/** Roles that may use the admin portal (section 3: administrator and dispatcher). */
export const portalRoles = ["admin", "dispatcher"] as const satisfies readonly StaffRole[];

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (staffRoles as readonly string[]).includes(value);
}

export function canUsePortal(role: StaffRole | null | undefined): boolean {
  return role != null && (portalRoles as readonly string[]).includes(role);
}
