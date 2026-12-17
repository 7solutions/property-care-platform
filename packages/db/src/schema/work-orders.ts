import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { baseColumns } from "./columns";
import { contract, servicePackage } from "./contracts";
import {
  reportEntryChannelEnum,
  workOrderOriginEnum,
  workOrderPriorityEnum,
  workOrderStatusEnum,
  workOrderTypeEnum,
} from "./enums";
import { currentTenant, isOffice, staffRole } from "./policies";
import { adminWrites, officeWrites, property } from "./properties";
import { profiles, tenant } from "./tenancy";

// Work orders and checklist templates (docs/fsd.md §4, §5 E AP-40 to AP-43, §8; decided
// 2026-12-07). Office staff (aal2) read and write work orders; admins write templates, office
// staff read them. The status follows the plan and field statuses are never set from the
// portal (app.work_order_rules, migration 0014). Owners see no work orders in this module.
// Technicians read their assigned orders only once app.technician_access_enabled() is switched
// on (migration 0013): it stays off until the field app has two-factor login.

const inTenant = sql`tenant_id = ${currentTenant}`;
const technicianAccess = sql`(select app.technician_access_enabled()) and ${staffRole} = 'technician'`;

/**
 * Checklist template (§8): items are { id, text, photoRequired, perRoom }. A visit uses the
 * template of its contract's package, else the default of its type (package_id null). Work
 * orders copy the items, so editing a template never changes existing orders.
 */
export const checklistTemplate = pgTable(
  "checklist_template",
  {
    ...baseColumns,
    name: text("name").notNull(),
    workOrderType: workOrderTypeEnum("work_order_type").notNull(),
    packageId: uuid("package_id"),
    items: jsonb("items").notNull().default([]),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.packageId, t.tenantId],
      foreignColumns: [servicePackage.id, servicePackage.tenantId],
    }),
    unique("checklist_template_id_tenant_unique").on(t.id, t.tenantId),
    uniqueIndex("checklist_template_active_unique")
      .on(
        t.tenantId,
        t.workOrderType,
        sql`coalesce(${t.packageId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.active} and ${t.deletedAt} is null`),
    check("checklist_template_items_array", sql`jsonb_typeof(${t.items}) = 'array'`),
    check("checklist_template_name_length", sql`length(${t.name}) between 1 and 120`),
    pgPolicy("checklist_template_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
    ...adminWrites("checklist_template"),
  ],
);

/**
 * A work order (§8): visits, interventions, arrival preparation and the rest. The window is the
 * planned time in UTC; visits generated from a contract carry its month and number, unique per
 * contract (so a cancelled or deleted visit is never generated again).
 */
export const workOrder = pgTable(
  "work_order",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    type: workOrderTypeEnum("type").notNull(),
    status: workOrderStatusEnum("status").notNull().default("draft"),
    priority: workOrderPriorityEnum("priority").notNull().default("normal"),
    origin: workOrderOriginEnum("origin").notNull().default("office"),
    description: text("description"),
    windowFrom: timestamp("window_from", { withTimezone: true, mode: "date" }),
    windowTo: timestamp("window_to", { withTimezone: true, mode: "date" }),
    technicianId: uuid("technician_id"),
    /**
     * The technician suggested for a generated visit: the one of the property's most recent
     * visit who is still an active technician (decided 2026-12-17). Only a suggestion: it gives
     * no access and sends nothing; the dispatcher turns it into technician_id with one click.
     */
    suggestedTechnicianId: uuid("suggested_technician_id"),
    contractId: uuid("contract_id"),
    /** First day of the month a package visit belongs to. */
    visitMonth: date("visit_month"),
    visitNumber: integer("visit_number"),
    checklistTemplateId: uuid("checklist_template_id"),
    /** The template's items, copied when the template is set. */
    checklist: jsonb("checklist").notNull().default([]),
    /** Field app (next modules): start, finish, GPS at the start, time spent. */
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
    startLatitude: numeric("start_latitude", { precision: 9, scale: 6 }),
    startLongitude: numeric("start_longitude", { precision: 9, scale: 6 }),
    timeSpentMinutes: integer("time_spent_minutes"),
    /** The order this one came from (an intervention from a visit's finding). */
    parentId: uuid("parent_id"),
    cancelReason: text("cancel_reason"),
    /**
     * Visit report (§4.1 steps 4–6, decided 2026-12-07): who did the visit, who entered the
     * report and through which channel, the note for the owner, publishing, and the reason of
     * the last return for correction. Set only by the report functions (migration 0016).
     */
    performedBy: uuid("performed_by"),
    enteredBy: uuid("entered_by"),
    enteredVia: reportEntryChannelEnum("entered_via"),
    ownerNote: text("owner_note"),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }),
    publishedBy: uuid("published_by"),
    reopenReason: text("reopen_reason"),
    /**
     * Quotes (decided 2026-12-09): the actual cost of the work, in the approved quote's currency,
     * recorded by the office (public.set_work_order_actual_cost, migration 0025). Compared with the
     * approved quote for re-approval.
     */
    actualCostCents: integer("actual_cost_cents"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      name: "work_order_contract_fk",
      columns: [t.contractId, t.propertyId],
      foreignColumns: [contract.id, contract.propertyId],
    }),
    foreignKey({
      name: "work_order_technician_fk",
      columns: [t.technicianId, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "work_order_suggested_technician_fk",
      columns: [t.suggestedTechnicianId, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "work_order_template_fk",
      columns: [t.checklistTemplateId, t.tenantId],
      foreignColumns: [checklistTemplate.id, checklistTemplate.tenantId],
    }),
    foreignKey({
      name: "work_order_parent_fk",
      columns: [t.parentId, t.tenantId],
      foreignColumns: [t.id, t.tenantId],
    }),
    foreignKey({
      name: "work_order_performed_by_fk",
      columns: [t.performedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "work_order_entered_by_fk",
      columns: [t.enteredBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "work_order_published_by_fk",
      columns: [t.publishedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    unique("work_order_id_tenant_unique").on(t.id, t.tenantId),
    unique("work_order_id_property_unique").on(t.id, t.propertyId),
    unique("work_order_visit_unique").on(t.contractId, t.visitMonth, t.visitNumber),
    index("work_order_property_idx").on(t.propertyId),
    index("work_order_technician_window_idx").on(t.technicianId, t.windowFrom),
    index("work_order_window_idx").on(t.windowFrom),
    check("work_order_window_pair", sql`(${t.windowFrom} is null) = (${t.windowTo} is null)`),
    check("work_order_window_order", sql`${t.windowTo} > ${t.windowFrom}`),
    check(
      "work_order_visit_fields",
      sql`(${t.visitMonth} is null and ${t.visitNumber} is null) or (${t.visitMonth} is not null and ${t.visitNumber} between 1 and 31 and ${t.contractId} is not null and ${t.type} = 'visit' and extract(day from ${t.visitMonth}) = 1)`,
    ),
    check(
      "work_order_cancel_reason",
      sql`${t.status} <> 'cancelled' or length(trim(coalesce(${t.cancelReason}, ''))) between 1 and 500`,
    ),
    check("work_order_description_length", sql`length(${t.description}) <= 2000`),
    check("work_order_checklist_array", sql`jsonb_typeof(${t.checklist}) = 'array'`),
    check("work_order_owner_note_length", sql`length(${t.ownerNote}) <= 4000`),
    check("work_order_reopen_reason_length", sql`length(${t.reopenReason}) <= 500`),
    check(
      "work_order_published_status",
      sql`${t.publishedAt} is null or ${t.status} in ('reviewed', 'invoiced')`,
    ),
    check("work_order_actual_cost_range", sql`${t.actualCostCents} between 0 and 10000000`),
    check("work_order_time_spent_range", sql`${t.timeSpentMinutes} between 0 and 1440`),
    pgPolicy("work_order_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or (${technicianAccess} and deleted_at is null and technician_id = auth.uid() and status in ('scheduled', 'in_progress', 'completed')))`,
    }),
    ...officeWrites("work_order"),
  ],
);
