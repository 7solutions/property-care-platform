import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  inet,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { authenticatedRole, authUsers } from "drizzle-orm/supabase";
import { baseColumns } from "./columns";
import {
  auditActionEnum,
  currencyEnum,
  customerMemberRoleEnum,
  customerSourceEnum,
  customerStatusEnum,
  languageEnum,
  staffRoleEnum,
} from "./enums";
import { currentTenant, isAdmin, isOffice } from "./policies";

const inTenant = sql`tenant_id = ${currentTenant}`;

/** A company using the platform. Its tenant_id is its own id (rule 4). */
export const tenant = pgTable(
  "tenant",
  {
    ...baseColumns,
    name: text("name").notNull(),
    taxNumber: text("tax_number"),
    logoPath: text("logo_path"),
    currency: currencyEnum("currency").notNull().default("EUR"),
    settings: jsonb("settings").notNull().default({}),
  },
  (t) => [
    check("tenant_tenant_id_is_id", sql`${t.tenantId} = ${t.id}`),
    pgPolicy("tenant_select", { for: "select", to: authenticatedRole, using: inTenant }),
  ],
);

/** App user profile; id is the Supabase auth user id. role is set for staff only. */
export const profiles = pgTable(
  "profiles",
  {
    ...baseColumns,
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    language: languageEnum("language").notNull().default("bs"),
    role: staffRoleEnum("role"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    unique("profiles_id_tenant_unique").on(t.id, t.tenantId),
    index("profiles_tenant_idx").on(t.tenantId),
    pgPolicy("profiles_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (id = auth.uid() or ${isOffice})`,
    }),
    pgPolicy("profiles_update", {
      for: "update",
      to: authenticatedRole,
      using: sql`${inTenant} and (id = auth.uid() or ${isAdmin})`,
      withCheck: sql`${inTenant}`,
    }),
  ],
);

/** A customer (usually a family abroad) that owns properties. */
export const customer = pgTable(
  "customer",
  {
    ...baseColumns,
    name: text("name").notNull(),
    countryOfResidence: varchar("country_of_residence", { length: 2 }),
    language: languageEnum("language").notNull().default("bs"),
    phone: text("phone"),
    email: text("email"),
    whatsapp: text("whatsapp"),
    billingAddress: jsonb("billing_address"),
    taxNumber: text("tax_number"),
    notes: text("notes"),
    status: customerStatusEnum("status").notNull().default("lead"),
    source: customerSourceEnum("source"),
    referredByCustomerId: uuid("referred_by_customer_id"),
    /**
     * For the portal search (name, email, phone, WhatsApp); maintained by the database, without
     * Bosnian diacritics so "jovanovic" finds "Jovanović". The portal maps the typed text the
     * same way (apps/portal/lib/customers/query.ts, foldDiacritics).
     */
    searchText: text("search_text")
      .notNull()
      .generatedAlwaysAs(
        sql`translate(coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(whatsapp, ''), 'ČĆŠŽĐčćšžđ', 'CCSZDccszd')`,
      ),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({ columns: [t.referredByCustomerId], foreignColumns: [t.id] }),
    unique("customer_id_tenant_unique").on(t.id, t.tenantId),
    index("customer_tenant_idx").on(t.tenantId),
    check("customer_country_iso", sql`${t.countryOfResidence} ~ '^[A-Z]{2}$'`),
    pgPolicy("customer_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and (${isOffice} or app.is_customer_member(id))`,
    }),
    pgPolicy("customer_insert", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${inTenant} and ${isOffice}`,
    }),
    pgPolicy("customer_update", {
      for: "update",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
      withCheck: sql`${inTenant} and ${isOffice}`,
    }),
  ],
);

/** A person's access to a customer: owner, or family member with an optional approval right. */
export const customerMember = pgTable(
  "customer_member",
  {
    ...baseColumns,
    customerId: uuid("customer_id").notNull(),
    profileId: uuid("profile_id").notNull(),
    role: customerMemberRoleEnum("role").notNull(),
    canApprove: boolean("can_approve").notNull().default(false),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    // Composite keys keep customer, profile and membership in the same tenant.
    foreignKey({
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customer.id, customer.tenantId],
    }),
    foreignKey({
      columns: [t.profileId, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    uniqueIndex("customer_member_active_unique")
      .on(t.customerId, t.profileId)
      .where(sql`${t.deletedAt} is null`),
    index("customer_member_profile_idx").on(t.profileId),
    // §3: an owner always approves; can_approve matters for family members only.
    check("customer_member_owner_can_approve", sql`${t.role} <> 'owner' or ${t.canApprove}`),
    pgPolicy("customer_member_select", {
      for: "select",
      to: authenticatedRole,
      // Owners and members see the active memberships of their customers; office staff all.
      using: sql`${inTenant} and (${isOffice} or (deleted_at is null and app.is_customer_member(customer_id)))`,
    }),
    pgPolicy("customer_member_insert", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${inTenant} and ${isOffice}`,
    }),
    pgPolicy("customer_member_update", {
      for: "update",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isOffice}`,
      withCheck: sql`${inTenant} and ${isOffice}`,
    }),
  ],
);

/**
 * Append-only record of changes to approvals, amounts, statuses, keys and permissions
 * (rule 7). Rows are written by triggers only and can never be updated or deleted.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    ...baseColumns,
    actorId: uuid("actor_id"),
    objectType: text("object_type").notNull(),
    objectId: uuid("object_id").notNull(),
    action: auditActionEnum("action").notNull(),
    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    ip: inet("ip"),
    /** The scheduled job that made the change (actor_id is then null), migration 0033. */
    job: text("job"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    index("audit_log_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("audit_log_object_idx").on(t.objectType, t.objectId),
    pgPolicy("audit_log_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`${inTenant} and ${isAdmin}`,
    }),
    // Explicit: no role may update or delete audit rows through RLS. A trigger in
    // migration 0002 also blocks roles that bypass RLS.
    pgPolicy("audit_log_no_update", {
      as: "restrictive",
      for: "update",
      to: "public",
      using: sql`false`,
    }),
    pgPolicy("audit_log_no_delete", {
      as: "restrictive",
      for: "delete",
      to: "public",
      using: sql`false`,
    }),
  ],
);
