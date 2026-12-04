import { timestamp, uuid } from "drizzle-orm/pg-core";

const timestampUtc = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * Columns every table must have (CLAUDE.md, rule 4). Spread into each table:
 *
 *   export const property = pgTable("property", { ...baseColumns, address: text("address") });
 *
 * The foreign key from tenant_id to the tenant table is added with that table.
 */
export const baseColumns = {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  createdAt: timestampUtc("created_at").notNull().defaultNow(),
  updatedAt: timestampUtc("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
  deletedAt: timestampUtc("deleted_at"),
};
