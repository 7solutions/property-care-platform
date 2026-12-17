import { sql } from "drizzle-orm";
import {
  bigint,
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
import {
  assetTypeEnum,
  inspectionKindEnum,
  inspectionStatusEnum,
  propertyFeatureEnum,
  propertyStatusEnum,
  propertyTypeEnum,
  roomConditionEnum,
} from "./enums";
import { currentTenant, isAdmin, isOffice } from "./policies";
import { checklistAnswer } from "./reports";
import { customer, profiles, tenant } from "./tenancy";
import { workOrder } from "./work-orders";

// Properties, access details, rooms, equipment and the initial inspection (docs/fsd.md §5 C,
// §8). Office staff (aal2) read and write; owners and members read their own properties
// (app.is_property_member, migration 0008) and the initial inspection once it is completed.
// Access details are for office staff only (§12). Technicians read the property, rooms and
// equipment of their assigned work orders (technician access on since migration 0027), and
// access details only through public.work_order_access: while the order is open, audited.

const inTenant = sql`tenant_id = ${currentTenant}`;
const memberOfProperty = sql`(deleted_at is null and app.is_property_member(property_id))`;
const completedForMember = sql`app.is_completed_inspection_member(inspection_id)`;
/** Work order photos of the calling technician's order (switched off until the field app). */
const workOrderOfTechnician = sql`(work_order_id is not null and app.is_assigned_work_order(work_order_id))`;
const assignedToTechnician = sql`(deleted_at is null and app.is_assigned_property(property_id))`;

export const officeWrites = (table: string) => [
  pgPolicy(`${table}_insert`, {
    for: "insert",
    to: authenticatedRole,
    withCheck: sql`${inTenant} and ${isOffice}`,
  }),
  pgPolicy(`${table}_update`, {
    for: "update",
    to: authenticatedRole,
    using: sql`${inTenant} and ${isOffice}`,
    withCheck: sql`${inTenant} and ${isOffice}`,
  }),
];

/** Insert and update for admins at aal2 (price lists, packages, areas: §3). */
export const adminWrites = (table: string) => [
  pgPolicy(`${table}_insert`, {
    for: "insert",
    to: authenticatedRole,
    withCheck: sql`${inTenant} and ${isAdmin}`,
  }),
  pgPolicy(`${table}_update`, {
    for: "update",
    to: authenticatedRole,
    using: sql`${inTenant} and ${isAdmin}`,
    withCheck: sql`${inTenant} and ${isAdmin}`,
  }),
];
/**
 * Service areas of a tenant (Gradiška, Laktaši, Banja Luka, Prijedor): filters, routes and the
 * price list by area (AP-03, AP-32). Office staff read them; admins add and change them.
 */
export const area = pgTable(
  "area",
  {
    ...baseColumns,
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    unique("area_id_tenant_unique").on(t.id, t.tenantId),
    uniqueIndex("area_name_unique")
      .on(t.tenantId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy("area_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
    ...adminWrites("area"),
  ],
);

export const property = pgTable(
  "property",
  {
    ...baseColumns,
    customerId: uuid("customer_id").notNull(),
    name: text("name").notNull(),
    street: text("street").notNull(),
    postalCode: text("postal_code"),
    city: text("city").notNull(),
    /** Service area (AP-03, AP-32); replaced the free-text area in migration 0011. */
    areaId: uuid("area_id"),
    latitude: numeric("latitude", { precision: 9, scale: 6 }),
    longitude: numeric("longitude", { precision: 9, scale: 6 }),
    type: propertyTypeEnum("type").notNull().default("house"),
    livingAreaM2: integer("living_area_m2"),
    plotAreaM2: integer("plot_area_m2"),
    features: propertyFeatureEnum("features")
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: propertyStatusEnum("status").notNull().default("active"),
    notes: text("notes"),
    /** For the portal search, without Bosnian diacritics (as customer.search_text). */
    searchText: text("search_text")
      .notNull()
      .generatedAlwaysAs(
        sql`translate(coalesce(name, '') || ' ' || coalesce(street, '') || ' ' || coalesce(postal_code, '') || ' ' || coalesce(city, ''), 'ČĆŠŽĐčćšžđ', 'CCSZDccszd')`,
      ),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customer.id, customer.tenantId],
    }),
    foreignKey({ columns: [t.areaId, t.tenantId], foreignColumns: [area.id, area.tenantId] }),
    unique("property_id_tenant_unique").on(t.id, t.tenantId),
    // Lets a contract require that its property belongs to its customer.
    unique("property_id_customer_unique").on(t.id, t.customerId),
    index("property_customer_idx").on(t.customerId),
    check("property_latitude_range", sql`${t.latitude} between -90 and 90`),
    check("property_longitude_range", sql`${t.longitude} between -180 and 180`),
    check("property_gps_pair", sql`(${t.latitude} is null) = (${t.longitude} is null)`),
    check("property_living_area_positive", sql`${t.livingAreaM2} > 0`),
    check("property_plot_area_positive", sql`${t.plotAreaM2} > 0`),
    pgPolicy("property_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or (deleted_at is null and (app.is_customer_member(customer_id) or app.is_assigned_property(id))))`,
    }),
    ...officeWrites("property"),
  ],
);

/** Key, codes and neighbour (AP-20 access). Office staff only (§12). */
export const propertyAccess = pgTable(
  "property_access",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    keyLocation: text("key_location"),
    doorCode: text("door_code"),
    alarmCode: text("alarm_code"),
    neighbourName: text("neighbour_name"),
    neighbourPhone: text("neighbour_phone"),
    notes: text("notes"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    uniqueIndex("property_access_property_unique")
      .on(t.propertyId)
      .where(sql`${t.deletedAt} is null`),
    // Office staff only. Technicians read access details through public.work_order_access,
    // which checks the open assignment and audits every read (migration 0027).
    pgPolicy("property_access_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
    ...officeWrites("property_access"),
  ],
);

export const room = pgTable(
  "room",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    unique("room_id_property_unique").on(t.id, t.propertyId),
    index("room_property_idx").on(t.propertyId),
    pgPolicy("room_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or ${memberOfProperty} or ${assignedToTechnician})`,
    }),
    ...officeWrites("room"),
  ],
);

/** Equipment (AP-22): boiler, AC, furnace… with year, warranty and last service. */
export const asset = pgTable(
  "asset",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    type: assetTypeEnum("type").notNull(),
    makeModel: text("make_model"),
    installedYear: integer("installed_year"),
    warrantyUntil: date("warranty_until"),
    lastServiceOn: date("last_service_on"),
    notes: text("notes"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    index("asset_property_idx").on(t.propertyId),
    check("asset_installed_year_range", sql`${t.installedYear} between 1900 and 2100`),
    pgPolicy("asset_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or ${memberOfProperty} or ${assignedToTechnician})`,
    }),
    ...officeWrites("asset"),
  ],
);

/**
 * The initial inspection (AP-21). Locked once completed (migration 0009 triggers): no change
 * or deletion of it, its rooms or photos, for any role. Corrections go into addenda.
 * installations: { electricity|water|heating|gas: { state, note } };
 * meters: { electricity|water|gas: { meterNumber, reading } }.
 */
export const inspection = pgTable(
  "inspection",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    kind: inspectionKindEnum("kind").notNull().default("initial"),
    status: inspectionStatusEnum("status").notNull().default("draft"),
    inspectedOn: date("inspected_on"),
    installations: jsonb("installations").notNull().default({}),
    meters: jsonb("meters").notNull().default({}),
    risks: text("risks"),
    notes: text("notes"),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    completedBy: uuid("completed_by"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      columns: [t.completedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    unique("inspection_id_property_unique").on(t.id, t.propertyId),
    uniqueIndex("inspection_initial_unique")
      .on(t.propertyId)
      .where(sql`${t.kind} = 'initial' and ${t.deletedAt} is null`),
    check(
      "inspection_completed_has_date",
      sql`${t.status} <> 'completed' or ${t.inspectedOn} is not null`,
    ),
    pgPolicy("inspection_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or app.is_completed_inspection_member(id))`,
    }),
    ...officeWrites("inspection"),
  ],
);

/** Condition and note per room; room_name is copied in when the inspection is completed. */
export const inspectionRoom = pgTable(
  "inspection_room",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    inspectionId: uuid("inspection_id").notNull(),
    roomId: uuid("room_id").notNull(),
    roomName: text("room_name"),
    condition: roomConditionEnum("condition"),
    note: text("note"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      columns: [t.inspectionId, t.propertyId],
      foreignColumns: [inspection.id, inspection.propertyId],
    }),
    foreignKey({
      columns: [t.roomId, t.propertyId],
      foreignColumns: [room.id, room.propertyId],
    }),
    unique("inspection_room_unique").on(t.inspectionId, t.roomId),
    pgPolicy("inspection_room_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or ${completedForMember})`,
    }),
    ...officeWrites("inspection_room"),
  ],
);

/**
 * A photo in object storage (rule 9: the database keeps only the reference), per room or for
 * the property as a whole. Work orders will add their own column to this table (§8).
 */
export const photo = pgTable(
  "photo",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    /** A photo belongs to the initial inspection or to a work order's report (§8). */
    inspectionId: uuid("inspection_id"),
    workOrderId: uuid("work_order_id"),
    /** The checklist answer it documents; its room is taken over. */
    answerId: uuid("answer_id"),
    roomId: uuid("room_id"),
    storagePath: text("storage_path").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true, mode: "date" }),
    /** Where the photo was taken (FA-22), from the phone; both or neither. */
    latitude: numeric("latitude", { precision: 9, scale: 6 }),
    longitude: numeric("longitude", { precision: 9, scale: 6 }),
    uploadedBy: uuid("uploaded_by"),
    /**
     * When the scheduled cleanup removed the object of a removed photo from Storage (7 days
     * after deleted_at, decided 2026-12-17).
     */
    storageRemovedAt: timestamp("storage_removed_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      columns: [t.inspectionId, t.propertyId],
      foreignColumns: [inspection.id, inspection.propertyId],
    }),
    foreignKey({
      columns: [t.roomId, t.propertyId],
      foreignColumns: [room.id, room.propertyId],
    }),
    foreignKey({
      columns: [t.uploadedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "photo_work_order_fk",
      columns: [t.workOrderId, t.propertyId],
      foreignColumns: [workOrder.id, workOrder.propertyId],
    }),
    foreignKey({
      name: "photo_answer_fk",
      columns: [t.answerId, t.workOrderId],
      foreignColumns: [checklistAnswer.id, checklistAnswer.workOrderId],
    }),
    unique("photo_storage_path_unique").on(t.storagePath),
    unique("photo_id_work_order_unique").on(t.id, t.workOrderId),
    index("photo_inspection_idx").on(t.inspectionId),
    index("photo_work_order_idx").on(t.workOrderId),
    check("photo_parent", sql`(${t.inspectionId} is null) <> (${t.workOrderId} is null)`),
    check(
      "photo_answer_needs_work_order",
      sql`${t.answerId} is null or ${t.workOrderId} is not null`,
    ),
    check("photo_size_positive", sql`${t.sizeBytes} > 0`),
    check(
      "photo_position",
      sql`(${t.latitude} is null) = (${t.longitude} is null) and (${t.latitude} is null or (${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180))`,
    ),
    check("photo_content_type", sql`${t.contentType} in ('image/jpeg', 'image/png', 'image/webp')`),
    pgPolicy("photo_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or ${completedForMember} or ${workOrderOfTechnician})`,
    }),
    pgPolicy("photo_insert", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${inTenant} and (${isOffice} or ${workOrderOfTechnician})`,
    }),
    // Technicians remove a photo only through public.remove_work_order_photo (soft delete,
    // audited, migration 0031): what they record on site is evidence of the visit.
    pgPolicy("photo_delete", {
      for: "delete",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
  ],
);

/** An admin's correction below a completed inspection; never changed or deleted. */
export const inspectionAddendum = pgTable(
  "inspection_addendum",
  {
    ...baseColumns,
    propertyId: uuid("property_id").notNull(),
    inspectionId: uuid("inspection_id").notNull(),
    text: text("text").notNull(),
    authorId: uuid("author_id").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      columns: [t.inspectionId, t.propertyId],
      foreignColumns: [inspection.id, inspection.propertyId],
    }),
    foreignKey({
      columns: [t.authorId, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    index("inspection_addendum_inspection_idx").on(t.inspectionId),
    check("inspection_addendum_text_length", sql`length(${t.text}) between 1 and 2000`),
    pgPolicy("inspection_addendum_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or ${completedForMember})`,
    }),
    pgPolicy("inspection_addendum_insert", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${inTenant} and ${isAdmin} and author_id = auth.uid()`,
    }),
  ],
);
