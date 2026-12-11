import { can, canUsePortal, isStaffRole, type Action, type StaffRole } from "@pcp/shared";
import { z } from "zod";

/** Supabase assurance level: aal2 once the second factor (TOTP) is verified in this session. */
export type Aal = "aal1" | "aal2";

export type Session = {
  userId: string;
  email: string | null;
  tenantId: string | null;
  staffRole: StaffRole | null;
  aal: Aal;
};

const claimsSchema = z.object({
  sub: z.string().uuid(),
  email: z.string().optional(),
  tenant_id: z.string().uuid().optional(),
  staff_role: z.string().optional(),
  aal: z.unknown().optional(),
});

/** Session from verified JWT claims (supabase.auth.getClaims), or null without a valid session. */
export function parseClaims(claims: unknown): Session | null {
  const parsed = claimsSchema.safeParse(claims ?? {});
  if (!parsed.success) return null;
  const { sub, email, tenant_id, staff_role, aal } = parsed.data;
  return {
    userId: sub,
    email: email ?? null,
    tenantId: tenant_id ?? null,
    staffRole: isStaffRole(staff_role) ? staff_role : null,
    aal: aal === "aal2" ? "aal2" : "aal1",
  };
}

export type PortalAccess = "login" | "denied" | "secondFactor" | "fieldApp" | "allowed";

/**
 * The portal is for the office: admin and dispatcher of a tenant (docs/fsd.md, section 3),
 * always with two-factor login (section 9). The database enforces the same: staff policies
 * require aal2 (packages/db, migration 0004).
 *
 * Technicians (decided 2026-12-09) use the portal only to set up their login: after the invite
 * link they choose a password and set up two-factor login here, then see a page that sends them
 * to the field app ("fieldApp"). They never get portal pages or actions.
 */
export function portalAccess(session: Session | null): PortalAccess {
  if (!session) return "login";
  const technician = session.staffRole === "technician";
  if (!session.tenantId || (!canUsePortal(session.staffRole) && !technician)) return "denied";
  if (session.aal !== "aal2") return "secondFactor";
  return technician ? "fieldApp" : "allowed";
}

/** Which two-factor page a user at aal1 needs: set up an authenticator, or enter a code. */
export function secondFactorStep(verifiedFactors: number): "enroll" | "verify" {
  return verifiedFactors > 0 ? "verify" : "enroll";
}

export const paths = {
  login: "/login",
  verify: "/login/verify",
  enroll: "/login/enroll",
  /** After an invite link: the new staff member chooses a password (then two-factor login). */
  setPassword: "/login/set-password",
  /** The invite link from Supabase's email lands here (token_hash, type=invite). */
  confirm: "/auth/confirm",
  /** Technicians with two-factor login set up: "sign in in the field app". */
  fieldApp: "/login/field-app",
  home: "/",
} as const;

const secondFactorPaths: readonly string[] = [paths.verify, paths.enroll];

function withNext(target: string, pathname: string, search: string) {
  if (pathname === paths.home || pathname.startsWith(paths.login)) return target;
  return `${target}?next=${encodeURIComponent(pathname + search)}`;
}

/**
 * Where proxy.ts sends a request, from the verified token alone (no extra network call),
 * or null to let it through. Pages check access again on the server.
 */
export function routeRequest(
  pathname: string,
  search: string,
  session: Session | null,
): string | null {
  const isLogin = pathname === paths.login;
  const isSecondFactor = secondFactorPaths.includes(pathname);
  // The invite link works in any state: it verifies its token and starts a session itself.
  if (pathname === paths.confirm) return null;
  // Choosing a password needs the session the invite link started, whatever its level.
  if (pathname === paths.setPassword) {
    return portalAccess(session) === "login" ? paths.login : null;
  }

  const isFieldApp = pathname === paths.fieldApp;
  switch (portalAccess(session)) {
    case "login":
      return isLogin ? null : withNext(paths.login, pathname, search);
    case "secondFactor":
      return isSecondFactor ? null : withNext(paths.verify, pathname, search);
    case "fieldApp":
      return isFieldApp ? null : paths.fieldApp;
    case "denied":
    case "allowed":
      return isLogin || isSecondFactor || isFieldApp ? paths.home : null;
  }
}

/**
 * May this session perform the action from the permission matrix in the portal? Server actions
 * check this first; RLS enforces the same in the database (rule 3).
 */
export function canAct(actor: Session | null, action: Action): actor is Session {
  if (portalAccess(actor) !== "allowed" || !actor?.staffRole) return false;
  return can(actor.staffRole, action);
}

/** An admin with a two-factor session may reset another user's second factor, never their own. */
export function canResetSecondFactor(actor: Session | null, targetUserId: string): boolean {
  if (portalAccess(actor) !== "allowed" || !actor?.staffRole) return false;
  return can(actor.staffRole, "user.resetSecondFactor") && actor.userId !== targetUserId;
}
