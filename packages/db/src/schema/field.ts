import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { baseColumns } from "./columns";
import { currentTenant, isOffice } from "./policies";
import { checklistAnswer } from "./reports";
import { profiles, tenant } from "./tenancy";
import { workOrder } from "./work-orders";

// The field app's completion (docs/fsd.md §7 FA-32; field app PR 4, decided 2026-12-15).

/**
 * An urgent finding (FA-32): raised by the database as soon as the order's technician saves an
 * issue with urgency "urgent", before the report is submitted, so the office sees it at once
 * (portal, until the notifications module exists). One per answer. Records whether the
 * technician called the office from the app's prompt, and who in the office took it over.
 * Written only by the functions of migration 0032; read by office staff of the tenant.
 */
export const fieldAlert = pgTable(
  "field_alert",
  {
    ...baseColumns,
    workOrderId: uuid("work_order_id").notNull(),
    propertyId: uuid("property_id").notNull(),
    answerId: uuid("answer_id").notNull(),
    raisedBy: uuid("raised_by").notNull(),
    raisedAt: timestamp("raised_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** When the technician tapped "Pozovi kancelariju" in the app's prompt (first tap only). */
    calledOfficeAt: timestamp("called_office_at", { withTimezone: true, mode: "date" }),
    /** "Preuzeto": an office user took the alert over. */
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true, mode: "date" }),
    acknowledgedBy: uuid("acknowledged_by"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      name: "field_alert_work_order_fk",
      columns: [t.workOrderId, t.propertyId],
      foreignColumns: [workOrder.id, workOrder.propertyId],
    }),
    foreignKey({
      name: "field_alert_answer_fk",
      columns: [t.answerId, t.workOrderId],
      foreignColumns: [checklistAnswer.id, checklistAnswer.workOrderId],
    }),
    foreignKey({
      name: "field_alert_raised_by_fk",
      columns: [t.raisedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "field_alert_acknowledged_by_fk",
      columns: [t.acknowledgedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    unique("field_alert_answer_unique").on(t.answerId),
    index("field_alert_open_idx").on(t.tenantId, t.acknowledgedAt, t.raisedAt),
    check(
      "field_alert_acknowledged",
      sql`(${t.acknowledgedAt} is null) = (${t.acknowledgedBy} is null)`,
    ),
    pgPolicy("field_alert_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`tenant_id = ${currentTenant} and ${isOffice}`,
    }),
  ],
);
