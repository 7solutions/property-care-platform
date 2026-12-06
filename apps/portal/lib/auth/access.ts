import { canUsePortal, isStaffRole, type StaffRole } from "@pcp/shared";
import { z } from "zod";

export type Session = {
  userId: string;
  email: string | null;
  tenantId: string | null;
  staffRole: StaffRole | null;
};

const claimsSchema = z.object({
  sub: z.string().uuid(),
  email: z.string().optional(),
  tenant_id: z.string().uuid().optional(),
  staff_role: z.string().optional(),
});

/** Session from verified JWT claims (supabase.auth.getClaims), or null without a valid session. */
export function parseClaims(claims: unknown): Session | null {
  const parsed = claimsSchema.safeParse(claims ?? {});
  if (!parsed.success) return null;
  const { sub, email, tenant_id, staff_role } = parsed.data;
  return {
    userId: sub,
    email: email ?? null,
    tenantId: tenant_id ?? null,
    staffRole: isStaffRole(staff_role) ? staff_role : null,
  };
}

export type PortalAccess = "login" | "denied" | "allowed";

/** The portal is for the office: admin and dispatcher of a tenant (docs/fsd.md, section 3). */
export function portalAccess(session: Session | null): PortalAccess {
  if (!session) return "login";
  if (!session.tenantId || !canUsePortal(session.staffRole)) return "denied";
  return "allowed";
}
