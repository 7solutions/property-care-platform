import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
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
import { contractStatusEnum, currencyEnum, serviceUnitEnum } from "./enums";
import { currentTenant, isOffice } from "./policies";
import { adminWrites, area, officeWrites, property } from "./properties";
import { customer, profiles, tenant } from "./tenancy";

// Packages, contracts and the price list of extra services (docs/fsd.md §5 D, AP-30 to AP-32;
// §8). Office staff (aal2) read everything; admins write packages, areas and prices. Contracts:
// the office prepares drafts at the package price, only admins activate them or set another
// price, and the terms of an active contract never change (triggers in migration 0011).
// Owners read their own active and ended contracts; family members and technicians do not.

const inTenant = sql`tenant_id = ${currentTenant}`;
const maxCents = 10_000_000;

/** A package of the catalogue (AP-31): Basic, Comfort, Premium. */
export const servicePackage = pgTable(
  "package",
  {
    ...baseColumns,
    name: text("name").notNull(),
    description: text("description"),
    visitsPerMonth: integer("visits_per_month").notNull(),
    includedServices: text("included_services")
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** The final monthly price the customer pays (open question: VAT). */
    priceCents: integer("price_cents").notNull(),
    currency: currencyEnum("currency").notNull().default("EUR"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    unique("package_id_tenant_unique").on(t.id, t.tenantId),
    uniqueIndex("package_name_unique")
      .on(t.tenantId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    check("package_visits_per_month_range", sql`${t.visitsPerMonth} between 1 and 31`),
    check("package_price_range", sql`${t.priceCents} between 0 and ${sql.raw(String(maxCents))}`),
    pgPolicy("package_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
    ...adminWrites("package"),
  ],
);

/**
 * A contract for one property (AP-30). The package's name, visits, services, price and
 * currency are copied in when the contract is created, so later package changes never reach it.
 */
export const contract = pgTable(
  "contract",
  {
    ...baseColumns,
    customerId: uuid("customer_id").notNull(),
    propertyId: uuid("property_id").notNull(),
    packageId: uuid("package_id").notNull(),
    status: contractStatusEnum("status").notNull().default("draft"),
    packageName: text("package_name").notNull(),
    visitsPerMonth: integer("visits_per_month").notNull(),
    includedServices: text("included_services").array().notNull(),
    priceCents: integer("price_cents").notNull(),
    currency: currencyEnum("currency").notNull(),
    startDate: date("start_date").notNull(),
    /** The contract's last day; it counts as ended from the next day. */
    endDate: date("end_date"),
    noticePeriodDays: integer("notice_period_days").notNull().default(30),
    limitWithoutApprovalCents: integer("limit_without_approval_cents").notNull().default(5000),
    emergencyLimitCents: integer("emergency_limit_cents").notNull().default(15000),
    responseDeadlineHours: integer("response_deadline_hours").notNull().default(48),
    scopeOfAuthority: text("scope_of_authority"),
    notes: text("notes"),
    activatedAt: timestamp("activated_at", { withTimezone: true, mode: "date" }),
    activatedBy: uuid("activated_by"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customer.id, customer.tenantId],
    }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      name: "contract_property_customer_fk",
      columns: [t.propertyId, t.customerId],
      foreignColumns: [property.id, property.customerId],
    }),
    foreignKey({
      columns: [t.packageId, t.tenantId],
      foreignColumns: [servicePackage.id, servicePackage.tenantId],
    }),
    foreignKey({ columns: [t.activatedBy], foreignColumns: [profiles.id] }),
    // Lets a work order require that its contract belongs to its property.
    unique("contract_id_property_unique").on(t.id, t.propertyId),
    index("contract_property_idx").on(t.propertyId),
    index("contract_customer_idx").on(t.customerId),
    uniqueIndex("contract_one_draft_per_property")
      .on(t.propertyId)
      .where(sql`${t.status} = 'draft' and ${t.deletedAt} is null`),
    check(
      "contract_limit_without_approval_range",
      sql`${t.limitWithoutApprovalCents} between 0 and ${sql.raw(String(maxCents))}`,
    ),
    check(
      "contract_emergency_limit_range",
      sql`${t.emergencyLimitCents} between 0 and ${sql.raw(String(maxCents))}`,
    ),
    check("contract_price_range", sql`${t.priceCents} between 0 and ${sql.raw(String(maxCents))}`),
    check("contract_response_deadline_range", sql`${t.responseDeadlineHours} between 1 and 720`),
    check("contract_notice_period_range", sql`${t.noticePeriodDays} between 0 and 365`),
    check("contract_end_after_start", sql`${t.endDate} >= ${t.startDate}`),
    pgPolicy("contract_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or (deleted_at is null and status <> 'draft' and app.is_customer_owner(customer_id)))`,
    }),
    ...officeWrites("contract"),
  ],
);

/** An extra service of the price list (AP-32), priced per area in service_price. */
export const serviceCatalogItem = pgTable(
  "service_catalog_item",
  {
    ...baseColumns,
    name: text("name").notNull(),
    description: text("description"),
    unit: serviceUnitEnum("unit").notNull(),
    requiresApproval: boolean("requires_approval").notNull().default(false),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    unique("service_catalog_item_id_tenant_unique").on(t.id, t.tenantId),
    uniqueIndex("service_catalog_item_name_unique")
      .on(t.tenantId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy("service_catalog_item_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
    ...adminWrites("service_catalog_item"),
  ],
);

/** The price of an extra service in one area; no row means not offered there. */
export const servicePrice = pgTable(
  "service_price",
  {
    ...baseColumns,
    itemId: uuid("item_id").notNull(),
    areaId: uuid("area_id").notNull(),
    priceCents: integer("price_cents").notNull(),
    currency: currencyEnum("currency").notNull().default("EUR"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.itemId, t.tenantId],
      foreignColumns: [serviceCatalogItem.id, serviceCatalogItem.tenantId],
    }),
    foreignKey({ columns: [t.areaId, t.tenantId], foreignColumns: [area.id, area.tenantId] }),
    uniqueIndex("service_price_item_area_unique")
      .on(t.itemId, t.areaId)
      .where(sql`${t.deletedAt} is null`),
    check("service_price_range", sql`${t.priceCents} between 0 and ${sql.raw(String(maxCents))}`),
    pgPolicy("service_price_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
    }),
    ...adminWrites("service_price"),
  ],
);
