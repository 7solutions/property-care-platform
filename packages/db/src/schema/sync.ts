import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { baseColumns } from "./columns";
import { currentTenant } from "./policies";
import { profiles } from "./tenancy";

// The field app's offline sync (docs/fsd.md §7, §9; field app PR 3a, decided 2026-12-15).

/**
 * The Idempotency-Key store (rule 8): the answer to a write, kept per user and key for 30 days,
 * so a write the app repeats after losing its answer gets the same answer back, and a key sent
 * again with another request is refused. Only successful answers of writes are stored: a refusal
 * depends on the order's state at that moment (an order given back to the technician must accept
 * the same command again). Written only by public.save_idempotent_response (migration 0031); users
 * read their own rows. Expired rows are deleted daily by the idempotency_expiry job (migration 0033).
 */
export const apiIdempotency = pgTable(
  "api_idempotency",
  {
    ...baseColumns,
    userId: uuid("user_id").notNull(),
    key: text("key").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    /** SHA-256 (hex) of the request body in canonical JSON. */
    bodyHash: text("body_hash").notNull(),
    status: integer("status").notNull(),
    response: jsonb("response").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" })
      .notNull()
      .default(sql`now() + interval '30 days'`),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
      name: "api_idempotency_user_fk",
    }),
    unique("api_idempotency_user_key_unique").on(t.userId, t.key),
    index("api_idempotency_expires_idx").on(t.expiresAt),
    check("api_idempotency_key", sql`char_length(${t.key}) between 1 and 255`),
    check("api_idempotency_method", sql`${t.method} in ('POST', 'PUT', 'PATCH', 'DELETE')`),
    check(
      "api_idempotency_path",
      sql`${t.path} like '/api/v1/%' and char_length(${t.path}) <= 500`,
    ),
    check("api_idempotency_body_hash", sql`${t.bodyHash} ~ '^[0-9a-f]{64}$'`),
    check("api_idempotency_status", sql`${t.status} between 200 and 299`),
    pgPolicy("api_idempotency_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`tenant_id = ${currentTenant} and user_id = (select auth.uid())`,
    }),
  ],
);
