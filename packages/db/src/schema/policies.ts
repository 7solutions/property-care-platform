import { sql } from "drizzle-orm";

/**
 * SQL helpers for row-level security. The functions live in the "app" schema
 * (migration 0000) and read the JWT claims set by the custom access token hook.
 * The token carries only tenant_id and the staff role; owner/member access is
 * always checked through customer_member.
 */
export const currentTenant = sql`app.tenant_id()`;
export const isOffice = sql`app.staff_role() in ('admin', 'dispatcher')`;
export const isAdmin = sql`app.staff_role() = 'admin'`;
