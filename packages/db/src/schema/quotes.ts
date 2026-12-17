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
import { contract, serviceCatalogItem } from "./contracts";
import {
  approvalChannelEnum,
  approvalDecisionEnum,
  currencyEnum,
  quoteLineKindEnum,
  quoteStatusEnum,
  serviceUnitEnum,
  writtenSourceEnum,
} from "./enums";
import { currentTenant, isOffice } from "./policies";
import { property } from "./properties";
import { customerMember, profiles, tenant } from "./tenancy";
import { workOrder } from "./work-orders";

// Quotes and approvals (docs/fsd.md §4.2, §8; decided 2026-12-09). Office staff (aal2) read
// these tables; nobody writes them directly: every change goes through the quote functions
// (SECURITY DEFINER, migration 0025), which check the caller, and triggers lock a quote's amounts
// once it is sent. Approvals are append-only. Owners and members read quotes only through the
// owner_quote views, which leave out the internal cost price.

const inTenant = sql`tenant_id = ${currentTenant}`;
const maxCents = 10_000_000;
const officeReads = (table: string) =>
  pgPolicy(`${table}_select`, {
    for: "select",
    to: authenticatedRole,
    using: sql`${inTenant} and ${isOffice}`,
  });

/**
 * A quote for a work order. The total is the sum of the line totals (kept by a trigger). When
 * sent, the contract's limits are copied in (0 without an active contract) and the deadline is
 * set from its response hours; the deadline drives reminders only, quotes never expire.
 */
export const quote = pgTable(
  "quote",
  {
    ...baseColumns,
    workOrderId: uuid("work_order_id").notNull(),
    propertyId: uuid("property_id").notNull(),
    status: quoteStatusEnum("status").notNull().default("draft"),
    currency: currencyEnum("currency").notNull(),
    totalCents: integer("total_cents").notNull().default(0),
    description: text("description"),
    proposedDate: date("proposed_date"),
    /** The quote this one replaces (re-approval after the actual cost). */
    replacesQuoteId: uuid("replaces_quote_id"),
    createdBy: uuid("created_by").notNull(),
    /** Snapshot when sent: the contract in force and its limits (in the quote's currency). */
    contractId: uuid("contract_id"),
    limitWithoutApprovalCents: integer("limit_without_approval_cents"),
    emergencyLimitCents: integer("emergency_limit_cents"),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    sentBy: uuid("sent_by"),
    deadlineAt: timestamp("deadline_at", { withTimezone: true, mode: "date" }),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true, mode: "date" }),
    withdrawReason: text("withdraw_reason"),
    /**
     * Reminder states (decided 2026-12-09 and 2026-12-17), recorded once by the scheduled job:
     * the owner's reminder 24 hours before the deadline and the dispatcher's alert at it. Until
     * notifications exist the portal shows them; the notifications will send on them.
     */
    ownerReminderAt: timestamp("owner_reminder_at", { withTimezone: true, mode: "date" }),
    dispatcherAlertAt: timestamp("dispatcher_alert_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.propertyId, t.tenantId],
      foreignColumns: [property.id, property.tenantId],
    }),
    foreignKey({
      name: "quote_work_order_fk",
      columns: [t.workOrderId, t.propertyId],
      foreignColumns: [workOrder.id, workOrder.propertyId],
    }),
    foreignKey({
      name: "quote_contract_fk",
      columns: [t.contractId, t.propertyId],
      foreignColumns: [contract.id, contract.propertyId],
    }),
    foreignKey({
      name: "quote_replaces_fk",
      columns: [t.replacesQuoteId, t.workOrderId],
      foreignColumns: [t.id, t.workOrderId],
    }),
    foreignKey({
      name: "quote_created_by_fk",
      columns: [t.createdBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    foreignKey({
      name: "quote_sent_by_fk",
      columns: [t.sentBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    unique("quote_id_tenant_unique").on(t.id, t.tenantId),
    unique("quote_id_property_unique").on(t.id, t.propertyId),
    unique("quote_id_work_order_unique").on(t.id, t.workOrderId),
    uniqueIndex("quote_one_open_per_work_order")
      .on(t.workOrderId)
      .where(sql`${t.status} in ('draft', 'sent') and ${t.deletedAt} is null`),
    index("quote_status_deadline_idx").on(t.tenantId, t.status, t.deadlineAt),
    check("quote_total_range", sql`${t.totalCents} between 0 and 1000000000`),
    check("quote_description_length", sql`length(${t.description}) <= 2000`),
    check("quote_withdraw_reason_length", sql`length(${t.withdrawReason}) <= 500`),
    check(
      "quote_sent_fields",
      sql`${t.status} not in ('sent', 'approved', 'rejected') or (${t.sentAt} is not null and ${t.sentBy} is not null and ${t.deadlineAt} is not null and ${t.limitWithoutApprovalCents} is not null and ${t.emergencyLimitCents} is not null)`,
    ),
    check(
      "quote_withdrawn_fields",
      sql`(${t.status} = 'withdrawn') = (${t.withdrawnAt} is not null)`,
    ),
    check("quote_not_replacing_itself", sql`${t.replacesQuoteId} <> ${t.id}`),
    officeReads("quote"),
  ],
);

/**
 * A line of a quote: from the price list (name, unit and the price for the property's area,
 * converted at the fixed rate when the list's currency differs, the original kept) or free.
 * The line total is computed by the database: quantity (thousandths) × unit price / 1000,
 * rounded with app.round_money (migration 0024). The cost price is internal.
 */
export const quoteLine = pgTable(
  "quote_line",
  {
    ...baseColumns,
    quoteId: uuid("quote_id").notNull(),
    position: integer("position").notNull(),
    kind: quoteLineKindEnum("kind").notNull(),
    catalogItemId: uuid("catalog_item_id"),
    description: text("description").notNull(),
    unit: serviceUnitEnum("unit").notNull(),
    quantityMilli: integer("quantity_milli").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    lineTotalCents: integer("line_total_cents")
      .notNull()
      .generatedAlwaysAs(sql`app.round_money(quantity_milli::numeric * unit_price_cents / 1000)`),
    originalUnitPriceCents: integer("original_unit_price_cents"),
    originalCurrency: currencyEnum("original_currency"),
    costPriceCents: integer("cost_price_cents"),
    requiresApproval: boolean("requires_approval").notNull().default(false),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({ columns: [t.quoteId, t.tenantId], foreignColumns: [quote.id, quote.tenantId] }),
    foreignKey({
      columns: [t.catalogItemId, t.tenantId],
      foreignColumns: [serviceCatalogItem.id, serviceCatalogItem.tenantId],
    }),
    index("quote_line_quote_idx").on(t.quoteId),
    check("quote_line_quantity_range", sql`${t.quantityMilli} between 1 and 100000000`),
    check(
      "quote_line_unit_price_range",
      sql`${t.unitPriceCents} between 0 and ${sql.raw(String(maxCents))}`,
    ),
    check("quote_line_total_range", sql`${t.lineTotalCents} <= ${sql.raw(String(maxCents))}`),
    check(
      "quote_line_cost_price_range",
      sql`${t.costPriceCents} between 0 and ${sql.raw(String(maxCents))}`,
    ),
    check(
      "quote_line_original_price",
      sql`(${t.originalUnitPriceCents} is null) = (${t.originalCurrency} is null)`,
    ),
    check("quote_line_description_length", sql`length(${t.description}) between 1 and 500`),
    officeReads("quote_line"),
  ],
);

/**
 * A decision on a quote, append-only (rule 7). One per quote. app: the owner or a member with
 * the approval right in the owner app; phone and written: recorded by the office, naming who
 * decided on the owner's side; auto: within the limit; emergency: the office alone, with a reason.
 */
export const approval = pgTable(
  "approval",
  {
    ...baseColumns,
    quoteId: uuid("quote_id").notNull(),
    decision: approvalDecisionEnum("decision").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: currencyEnum("currency").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    channel: approvalChannelEnum("channel").notNull(),
    /** Who decided on the owner's side (customer_member): app, phone and written. */
    memberId: uuid("member_id"),
    /** Who entered it: the office user, the owner or member in the app, the sender for auto. */
    enteredBy: uuid("entered_by").notNull(),
    device: text("device"),
    reason: text("reason"),
    writtenSource: writtenSourceEnum("written_source"),
    /** When the owner's written message was sent. */
    messageAt: timestamp("message_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({ columns: [t.quoteId, t.tenantId], foreignColumns: [quote.id, quote.tenantId] }),
    foreignKey({ columns: [t.memberId], foreignColumns: [customerMember.id] }),
    foreignKey({ columns: [t.enteredBy], foreignColumns: [profiles.id] }),
    unique("approval_id_quote_unique").on(t.id, t.quoteId),
    uniqueIndex("approval_one_per_quote").on(t.quoteId),
    check("approval_amount_range", sql`${t.amountCents} between 0 and 1000000000`),
    check(
      "approval_member_channel",
      sql`(${t.memberId} is not null) = (${t.channel} in ('app', 'phone', 'written'))`,
    ),
    check(
      "approval_written_fields",
      sql`(${t.channel} = 'written') = (${t.writtenSource} is not null and ${t.messageAt} is not null)`,
    ),
    check(
      "approval_reason_required",
      sql`not (${t.channel} = 'emergency' or (${t.decision} = 'rejected' and ${t.channel} <> 'app')) or length(trim(coalesce(${t.reason}, ''))) > 0`,
    ),
    check(
      "approval_auto_emergency_approve",
      sql`${t.channel} not in ('auto', 'emergency') or ${t.decision} = 'approved'`,
    ),
    check("approval_device_channel", sql`${t.device} is null or ${t.channel} = 'app'`),
    check("approval_reason_length", sql`length(${t.reason}) <= 500`),
    check("approval_device_length", sql`length(${t.device}) <= 200`),
    officeReads("approval"),
  ],
);

/**
 * Evidence of a written decision (decided 2026-12-09): a screenshot or PDF of the owner's
 * e-mail, WhatsApp or SMS, uploaded through a signed URL (rule 9) to the private
 * approval-evidence bucket. Linked to the approval when the decision is recorded; immutable then.
 */
export const approvalEvidence = pgTable(
  "approval_evidence",
  {
    ...baseColumns,
    quoteId: uuid("quote_id").notNull(),
    propertyId: uuid("property_id").notNull(),
    approvalId: uuid("approval_id"),
    storagePath: text("storage_path").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({ columns: [t.quoteId, t.tenantId], foreignColumns: [quote.id, quote.tenantId] }),
    foreignKey({
      name: "approval_evidence_quote_property_fk",
      columns: [t.quoteId, t.propertyId],
      foreignColumns: [quote.id, quote.propertyId],
    }),
    foreignKey({
      name: "approval_evidence_approval_fk",
      columns: [t.approvalId, t.quoteId],
      foreignColumns: [approval.id, approval.quoteId],
    }),
    foreignKey({
      name: "approval_evidence_uploaded_by_fk",
      columns: [t.uploadedBy, t.tenantId],
      foreignColumns: [profiles.id, profiles.tenantId],
    }),
    unique("approval_evidence_storage_path_unique").on(t.storagePath),
    index("approval_evidence_quote_idx").on(t.quoteId),
    check(
      "approval_evidence_content_type",
      sql`${t.contentType} in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')`,
    ),
    check("approval_evidence_size", sql`${t.sizeBytes} between 1 and 10485760`),
    officeReads("approval_evidence"),
  ],
);
