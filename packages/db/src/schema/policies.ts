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
 *
 * Since migration 0019 both helpers read the caller's profile. Policies call them as
 * (select app.…()) so Postgres evaluates them once per query (an InitPlan), not once per row.
 */
export const currentTenant = sql`(select app.tenant_id())`;
export const staffRole = sql`(select app.staff_role())`;
export const isOffice = sql`${staffRole} in ('admin', 'dispatcher')`;
export const isAdmin = sql`${staffRole} = 'admin'`;
