import { sql } from "drizzle-orm";

/**
 * SQL helpers for row-level security. The functions live in the "app" schema
 * (migration 0000) and read the JWT claims set by the custom access token hook.
 * The token carries only tenant_id and the staff role; owner/member access is
 * always checked through customer_member.
 *
 * app.staff_role() returns the role only for a two-factor session (aal2, migration 0004), so
 * every policy built on isOffice or isAdmin requires two-factor login. Owner/member access and
 * a user's own profile work at aal1.
 */
export const currentTenant = sql`app.tenant_id()`;
export const isOffice = sql`app.staff_role() in ('admin', 'dispatcher')`;
export const isAdmin = sql`app.staff_role() = 'admin'`;
