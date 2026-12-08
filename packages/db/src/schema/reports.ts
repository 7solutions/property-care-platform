import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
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
import {
  answerResultEnum,
  findingUrgencyEnum,
  meterTypeEnum,
  meterUnitEnum,
  meterWarningEnum,
} from "./enums";
import { currentTenant, isOffice } from "./policies";
import { officeWrites, photo, property, room } from "./properties";
import { tenant } from "./tenancy";
import { workOrder } from "./work-orders";

// Visit reports (docs/fsd.md §4.1 steps 4–6, §5 E AP-44/AP-45, §6 FA-20–FA-26, §8; decided
// 2026-12-07). Office staff (aal2) enter reports in the pilot; the assigned technician will,
// once technician access is switched on (migration 0013). Answers and readings are written
// through the report functions and checked by triggers (migration 0016). Owners and members
// never read these tables: published reports reach them only through the owner_report views,
// which list safe columns only. They do read the meters of their own properties.

const inTenant = sql`tenant_id = ${currentTenant}`;
const ofTechnician = sql`app.is_assigned_work_order(work_order_id)`;
const memberOfProperty = sql`(deleted_at is null and app.is_property_member(property_id))`;
const assignedToTechnician = sql`(deleted_at is null and app.is_assigned_property(property_id))`;

/** Office staff, or the technician of the order once technician access is on. */
const reportPolicies = (table: string) => [
  pgPolicy(`${table}_select`, {
    for: "select",
    to: authenticatedRole,
    using: sql`${inTenant} and (${isOffice} or ${ofTechnician})`,
  }),
  pgPolicy(`${table}_insert`, {
    for: "insert",
    to: authenticatedRole,
    withCheck: sql`${inTenant} and (${isOffice} or ${ofTechnician})`,
  }),
  pgPolicy(`${table}_update`, {
    for: "update",
    to: authenticatedRole,
    using: sql`${inTenant} and (${isOffice} or ${ofTechnician})`,
    withCheck: sql`${inTenant} and (${isOffice} or ${ofTechnician})`,
  }),
];

/** A meter of a property ("Struja VT", "Struja NT", "Voda kupatilo"); readings refer to it. */
export const meter = pgTable(
  "meter",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    meterType: meterTypeEnum("meter_type").notNull(),
    label: text("label").notNull(),
    serialNumber: text("serial_number"),
    unit: meterUnitEnum("unit").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    unique("meter_id_property_unique").on(t.id, t.propertyId),
    uniqueIndex("meter_label_unique")
      .on(t.propertyId, sql`lower(${t.label})`)
      .where(sql`${t.deletedAt} is null`),
    check("meter_label_length", sql`length(${t.label}) between 1 and 60`),
    check("meter_serial_number_length", sql`length(${t.serialNumber}) <= 60`),
    check(
      "meter_unit_fits_type",
      sql`(${t.meterType} = 'electricity' and ${t.unit} = 'kWh') or (${t.meterType} = 'water' and ${t.unit} = 'm3') or ${t.meterType} = 'gas'`,
    ),
    pgPolicy("meter_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or ${memberOfProperty} or ${assignedToTechnician})`,
    }),
    ...officeWrites("meter"),
  ],
);

/** A checklist answer (FA-20): per item, and per room for items checked in every room. */
export const checklistAnswer = pgTable(
  "checklist_answer",
  {
    ...baseColumns,
    workOrderId: uuid("work_order_id").notNull(),
    propertyId: uuid("property_id").notNull(),
    /** The id of the item in the work order's checklist copy. */
    itemId: uuid("item_id").notNull(),
    roomId: uuid("room_id"),
    result: answerResultEnum("result").notNull(),
    note: text("note"),
    /** Issues only; becomes the proposed intervention's priority. */
    urgency: findingUrgencyEnum("urgency"),
    /** "Riješeno na licu mjesta": shown to the owner, but no intervention is proposed. */
    resolvedOnSite: boolean("resolved_on_site").notNull().default(false),
    /** The proposed intervention created from this issue on submit. */
    findingWorkOrderId: uuid("finding_work_order_id"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      name: "checklist_answer_work_order_fk",
      columns: [t.workOrderId, t.propertyId],
      foreignColumns: [workOrder.id, workOrder.propertyId],
    }),
    foreignKey({
      name: "checklist_answer_room_fk",
      columns: [t.roomId, t.propertyId],
      foreignColumns: [room.id, room.propertyId],
    }),
    foreignKey({
      name: "checklist_answer_finding_fk",
      columns: [t.findingWorkOrderId, t.tenantId],
      foreignColumns: [workOrder.id, workOrder.tenantId],
    }),
    unique("checklist_answer_id_work_order_unique").on(t.id, t.workOrderId),
    unique("checklist_answer_item_room_unique")
      .on(t.workOrderId, t.itemId, t.roomId)
      .nullsNotDistinct(),
    check(
      "checklist_answer_issue_note",
      sql`${t.result} <> 'issue' or length(trim(coalesce(${t.note}, ''))) > 0`,
    ),
    check(
      "checklist_answer_issue_fields",
      sql`${t.result} = 'issue' or (${t.urgency} is null and not ${t.resolvedOnSite})`,
    ),
    check("checklist_answer_note_length", sql`length(${t.note}) <= 2000`),
    ...reportPolicies("checklist_answer"),
  ],
);

/** A meter reading of a visit (FA-26); the warning is computed by the database. */
export const meterReading = pgTable(
  "meter_reading",
  {
    /** Chosen by the client, so a retried batch updates the same reading. */
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    workOrderId: uuid("work_order_id").notNull(),
    meterId: uuid("meter_id").notNull(),
    value: numeric("value", { precision: 14, scale: 3 }).notNull(),
    photoId: uuid("photo_id"),
    readAt: timestamp("read_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    warning: meterWarningEnum("warning"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      name: "meter_reading_work_order_fk",
      columns: [t.workOrderId, t.propertyId],
      foreignColumns: [workOrder.id, workOrder.propertyId],
    }),
    foreignKey({
      name: "meter_reading_meter_fk",
      columns: [t.meterId, t.propertyId],
      foreignColumns: [meter.id, meter.propertyId],
    }),
    foreignKey({
      name: "meter_reading_photo_fk",
      columns: [t.photoId, t.workOrderId],
      foreignColumns: [photo.id, photo.workOrderId],
    }),
    unique("meter_reading_one_per_visit").on(t.workOrderId, t.meterId),
    index("meter_reading_meter_read_at_idx").on(t.meterId, t.readAt),
    check("meter_reading_value_positive", sql`${t.value} >= 0`),
    ...reportPolicies("meter_reading"),
  ],
);
