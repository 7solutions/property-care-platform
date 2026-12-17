import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PROPERTY_TIME_ZONE,
  effectiveContractStatus,
  todayIn,
  type ApprovalChannel,
  type ApprovalDecision,
  type ContractStatus,
  type Currency,
  type QuoteLineKind,
  type QuoteStatus,
  type ServiceUnit,
  type WorkOrderType,
  type WrittenSource,
} from "@pcp/shared";
import { loadFailed } from "@/lib/data/load-error";
import { createClient } from "@/lib/supabase/server";
import { evidenceStorage } from "./storage";

// Quotes as the office sees them (portal pages). Reads go through the user's own session, so
// RLS decides: office staff (aal2) read the quotes, lines, approvals and evidence of their
// tenant. Writes go through the quote functions of migration 0025 (app/work-orders/[id]/quote-actions.ts).

export type QuoteLine = {
  id: string;
  position: number;
  kind: QuoteLineKind;
  catalogItemId: string | null;
  description: string;
  unit: ServiceUnit;
  quantityMilli: number;
  unitPriceCents: number;
  lineTotalCents: number;
  originalUnitPriceCents: number | null;
  originalCurrency: Currency | null;
  costPriceCents: number | null;
  requiresApproval: boolean;
};

export type Evidence = {
  id: string;
  approvalId: string | null;
  contentType: string;
  createdAt: string;
  url: string | null;
};

export type QuoteApproval = {
  decision: ApprovalDecision;
  amountCents: number;
  currency: Currency;
  decidedAt: string;
  channel: ApprovalChannel;
  memberName: string | null;
  enteredByName: string | null;
  device: string | null;
  reason: string | null;
  writtenSource: WrittenSource | null;
  messageAt: string | null;
};

export type Quote = {
  id: string;
  workOrderId: string;
  status: QuoteStatus;
  currency: Currency;
  totalCents: number;
  description: string | null;
  proposedDate: string | null;
  replacesQuoteId: string | null;
  limitWithoutApprovalCents: number | null;
  emergencyLimitCents: number | null;
  sentAt: string | null;
  deadlineAt: string | null;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  createdAt: string;
  lines: QuoteLine[];
  approval: QuoteApproval | null;
  evidence: Evidence[];
};

export type Approver = { id: string; name: string; role: "owner" | "member"; canApprove: boolean };

export type CatalogOption = {
  id: string;
  name: string;
  unit: ServiceUnit;
  priceCents: number;
  currency: Currency;
  requiresApproval: boolean;
};

export type ContractTerms = {
  currency: Currency;
  limitWithoutApprovalCents: number;
  emergencyLimitCents: number;
  responseDeadlineHours: number;
} | null;

type QuoteRow = {
  id: string;
  work_order_id: string;
  status: QuoteStatus;
  currency: Currency;
  total_cents: number;
  description: string | null;
  proposed_date: string | null;
  replaces_quote_id: string | null;
  limit_without_approval_cents: number | null;
  emergency_limit_cents: number | null;
  sent_at: string | null;
  deadline_at: string | null;
  withdrawn_at: string | null;
  withdraw_reason: string | null;
  created_at: string;
};

const quoteColumns =
  "id, work_order_id, status, currency, total_cents, description, proposed_date, replaces_quote_id, limit_without_approval_cents, emergency_limit_cents, sent_at, deadline_at, withdrawn_at, withdraw_reason, created_at";

/** The quotes of a work order, newest first, with lines, decision and evidence. */
export async function listWorkOrderQuotes(workOrderId: string): Promise<Quote[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("quote")
    .select(quoteColumns)
    .eq("work_order_id", workOrderId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) loadFailed("Quote list", error);
  return withDetails(supabase, (data ?? []) as QuoteRow[]);
}

async function withDetails(supabase: SupabaseClient, rows: QuoteRow[]): Promise<Quote[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [lines, approvals, evidence] = await Promise.all([
    supabase
      .from("quote_line")
      .select(
        "id, quote_id, position, kind, catalog_item_id, description, unit, quantity_milli, unit_price_cents, line_total_cents, original_unit_price_cents, original_currency, cost_price_cents, requires_approval",
      )
      .in("quote_id", ids)
      .is("deleted_at", null)
      .order("position"),
    supabase
      .from("approval")
      .select(
        "quote_id, decision, amount_cents, currency, decided_at, channel, member_id, entered_by, device, reason, written_source, message_at",
      )
      .in("quote_id", ids),
    supabase
      .from("approval_evidence")
      .select("id, quote_id, approval_id, storage_path, content_type, created_at")
      .in("quote_id", ids)
      .is("deleted_at", null)
      .order("created_at"),
  ]);
  if (lines.error) loadFailed("Quote lines", lines.error);
  if (approvals.error) loadFailed("Approvals", approvals.error);
  if (evidence.error) loadFailed("Approval evidence", evidence.error);

  type ApprovalRow = {
    quote_id: string;
    decision: ApprovalDecision;
    amount_cents: number;
    currency: Currency;
    decided_at: string;
    channel: ApprovalChannel;
    member_id: string | null;
    entered_by: string;
    device: string | null;
    reason: string | null;
    written_source: WrittenSource | null;
    message_at: string | null;
  };
  type EvidenceRow = {
    id: string;
    quote_id: string;
    approval_id: string | null;
    storage_path: string;
    content_type: string;
    created_at: string;
  };
  const approvalRows = (approvals.data ?? []) as ApprovalRow[];
  const evidenceRows = (evidence.data ?? []) as EvidenceRow[];
  const names = await nameLookup(
    supabase,
    approvalRows.map((a) => a.member_id).filter((id): id is string => id !== null),
    approvalRows.map((a) => a.entered_by),
  );
  const urls = await evidenceStorage().viewUrls(
    supabase,
    "approval_evidence",
    evidenceRows.map((row) => row.storage_path),
  );

  return rows.map((row) => {
    const approval = approvalRows.find((a) => a.quote_id === row.id);
    return {
      id: row.id,
      workOrderId: row.work_order_id,
      status: row.status,
      currency: row.currency,
      totalCents: row.total_cents,
      description: row.description,
      proposedDate: row.proposed_date,
      replacesQuoteId: row.replaces_quote_id,
      limitWithoutApprovalCents: row.limit_without_approval_cents,
      emergencyLimitCents: row.emergency_limit_cents,
      sentAt: row.sent_at,
      deadlineAt: row.deadline_at,
      withdrawnAt: row.withdrawn_at,
      withdrawReason: row.withdraw_reason,
      createdAt: row.created_at,
      lines: (
        (lines.data ?? []) as {
          id: string;
          quote_id: string;
          position: number;
          kind: QuoteLineKind;
          catalog_item_id: string | null;
          description: string;
          unit: ServiceUnit;
          quantity_milli: number;
          unit_price_cents: number;
          line_total_cents: number;
          original_unit_price_cents: number | null;
          original_currency: Currency | null;
          cost_price_cents: number | null;
          requires_approval: boolean;
        }[]
      )
        .filter((line) => line.quote_id === row.id)
        .map((line) => ({
          id: line.id,
          position: line.position,
          kind: line.kind,
          catalogItemId: line.catalog_item_id,
          description: line.description,
          unit: line.unit,
          quantityMilli: line.quantity_milli,
          unitPriceCents: line.unit_price_cents,
          lineTotalCents: line.line_total_cents,
          originalUnitPriceCents: line.original_unit_price_cents,
          originalCurrency: line.original_currency,
          costPriceCents: line.cost_price_cents,
          requiresApproval: line.requires_approval,
        })),
      approval: approval
        ? {
            decision: approval.decision,
            amountCents: approval.amount_cents,
            currency: approval.currency,
            decidedAt: approval.decided_at,
            channel: approval.channel,
            memberName: approval.member_id ? (names.members.get(approval.member_id) ?? null) : null,
            enteredByName: names.profiles.get(approval.entered_by) ?? null,
            device: approval.device,
            reason: approval.reason,
            writtenSource: approval.written_source,
            messageAt: approval.message_at,
          }
        : null,
      evidence: evidenceRows
        .filter((e) => e.quote_id === row.id)
        .map((e) => ({
          id: e.id,
          approvalId: e.approval_id,
          contentType: e.content_type,
          createdAt: e.created_at,
          url: urls.get(e.storage_path) ?? null,
        })),
    };
  });
}

async function nameLookup(supabase: SupabaseClient, memberIds: string[], profileIds: string[]) {
  const members = new Map<string, string>();
  const profiles = new Map<string, string>();
  if (memberIds.length > 0) {
    const { data, error } = await supabase
      .from("customer_member")
      .select("id, profile:profiles(full_name)")
      .in("id", [...new Set(memberIds)]);
    if (error) loadFailed("Approver names", error);
    for (const row of (data ?? []) as unknown as {
      id: string;
      profile: { full_name: string } | null;
    }[]) {
      if (row.profile) members.set(row.id, row.profile.full_name);
    }
  }
  if (profileIds.length > 0) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", [...new Set(profileIds)]);
    if (error) loadFailed("Profile names", error);
    for (const row of (data ?? []) as { id: string; full_name: string }[]) {
      profiles.set(row.id, row.full_name);
    }
  }
  return { members, profiles };
}

/** Who can be named as the owner's side: the customer's members, owners first. */
export async function listApprovers(customerId: string): Promise<Approver[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_member")
    .select("id, role, can_approve, profile:profiles(full_name)")
    .eq("customer_id", customerId)
    .is("deleted_at", null);
  if (error) loadFailed("Approver list", error);
  return (
    (data ?? []) as unknown as {
      id: string;
      role: "owner" | "member";
      can_approve: boolean;
      profile: { full_name: string } | null;
    }[]
  )
    .map((row) => ({
      id: row.id,
      name: row.profile?.full_name ?? "–",
      role: row.role,
      canApprove: row.can_approve,
    }))
    .sort(
      (a, b) =>
        Number(b.role === "owner") - Number(a.role === "owner") ||
        a.name.localeCompare(b.name, "bs"),
    );
}

/** Price-list items offered in the property's area, with their price there. */
export async function listCatalogOptions(areaId: string | null): Promise<CatalogOption[]> {
  if (!areaId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("service_price")
    .select(
      "price_cents, currency, item:service_catalog_item(id, name, unit, requires_approval, active, deleted_at, sort_order)",
    )
    .eq("area_id", areaId)
    .is("deleted_at", null);
  if (error) loadFailed("Price list", error);
  return (
    (data ?? []) as unknown as {
      price_cents: number;
      currency: Currency;
      item: {
        id: string;
        name: string;
        unit: ServiceUnit;
        requires_approval: boolean;
        active: boolean;
        deleted_at: string | null;
        sort_order: number;
      } | null;
    }[]
  )
    .filter((row) => row.item && row.item.active && row.item.deleted_at === null)
    .sort(
      (a, b) =>
        a.item!.sort_order - b.item!.sort_order || a.item!.name.localeCompare(b.item!.name, "bs"),
    )
    .map((row) => ({
      id: row.item!.id,
      name: row.item!.name,
      unit: row.item!.unit,
      priceCents: row.price_cents,
      currency: row.currency,
      requiresApproval: row.item!.requires_approval,
    }));
}

/**
 * The contract in force for the property (the database's rule in app.quote_contract): the work
 * order's contract if active and started, else the property's; null means limits 0.
 */
export async function contractTermsFor(
  propertyId: string,
  contractId: string | null,
): Promise<ContractTerms> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract")
    .select(
      "id, status, start_date, end_date, currency, limit_without_approval_cents, emergency_limit_cents, response_deadline_hours",
    )
    .eq("property_id", propertyId)
    .is("deleted_at", null);
  if (error) loadFailed("Contract terms", error);
  const today = todayIn(PROPERTY_TIME_ZONE);
  const inForce = (
    (data ?? []) as {
      id: string;
      status: ContractStatus;
      start_date: string;
      end_date: string | null;
      currency: Currency;
      limit_without_approval_cents: number;
      emergency_limit_cents: number;
      response_deadline_hours: number;
    }[]
  )
    .filter(
      (c) =>
        effectiveContractStatus({ status: c.status, endDate: c.end_date }, today) === "active" &&
        c.start_date <= today,
    )
    .sort(
      (a, b) =>
        Number(b.id === contractId) - Number(a.id === contractId) ||
        b.start_date.localeCompare(a.start_date),
    )[0];
  return inForce
    ? {
        currency: inForce.currency,
        limitWithoutApprovalCents: inForce.limit_without_approval_cents,
        emergencyLimitCents: inForce.emergency_limit_cents,
        responseDeadlineHours: inForce.response_deadline_hours,
      }
    : null;
}

export type QuoteListRow = {
  id: string;
  workOrderId: string;
  status: QuoteStatus;
  currency: Currency;
  totalCents: number;
  sentAt: string | null;
  deadlineAt: string | null;
  /** Reminder states recorded by the scheduled job (migration 0033). */
  ownerReminderAt: string | null;
  dispatcherAlertAt: string | null;
  createdAt: string;
  workOrderType: WorkOrderType | null;
  propertyName: string | null;
  customerName: string | null;
};

export const quoteListFilters = [
  "open",
  "draft",
  "sent",
  "approved",
  "rejected",
  "withdrawn",
  "all",
] as const;
export type QuoteListFilter = (typeof quoteListFilters)[number];

/** The "Ponude" list: open (draft and sent) by default, waiting ones by deadline first. */
export async function listQuotes(filter: QuoteListFilter): Promise<QuoteListRow[]> {
  const supabase = await createClient();
  let query = supabase
    .from("quote")
    .select(listQuoteColumns)
    .is("deleted_at", null)
    .order("deadline_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(200);
  if (filter === "open") query = query.in("status", ["draft", "sent"]);
  else if (filter !== "all") query = query.eq("status", filter);
  const { data, error } = await query;
  if (error) loadFailed("Quote list", error);
  return toQuoteListRows(data);
}

/**
 * "Ponude bez odgovora" on the dashboard: sent quotes past their deadline, i.e. whose dispatcher
 * alert the scheduled job recorded (decided 2026-12-17), oldest deadline first. Office staff.
 */
export async function listUnansweredQuotes(): Promise<QuoteListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("quote")
    .select(listQuoteColumns)
    .is("deleted_at", null)
    .eq("status", "sent")
    .not("dispatcher_alert_at", "is", null)
    .order("deadline_at", { ascending: true })
    .limit(50);
  if (error) loadFailed("Unanswered quotes", error);
  return toQuoteListRows(data);
}

const listQuoteColumns =
  "id, work_order_id, status, currency, total_cents, sent_at, deadline_at, owner_reminder_at, dispatcher_alert_at, created_at, work_order:work_order!quote_work_order_fk(type, property:property(name, customer:customer(name)))";

function toQuoteListRows(data: unknown): QuoteListRow[] {
  return (
    (data ?? []) as unknown as {
      id: string;
      work_order_id: string;
      status: QuoteStatus;
      currency: Currency;
      total_cents: number;
      sent_at: string | null;
      deadline_at: string | null;
      owner_reminder_at: string | null;
      dispatcher_alert_at: string | null;
      created_at: string;
      work_order: {
        type: WorkOrderType;
        property: { name: string; customer: { name: string } | null } | null;
      } | null;
    }[]
  ).map((row) => ({
    id: row.id,
    workOrderId: row.work_order_id,
    status: row.status,
    currency: row.currency,
    totalCents: row.total_cents,
    sentAt: row.sent_at,
    deadlineAt: row.deadline_at,
    ownerReminderAt: row.owner_reminder_at,
    dispatcherAlertAt: row.dispatcher_alert_at,
    createdAt: row.created_at,
    workOrderType: row.work_order?.type ?? null,
    propertyName: row.work_order?.property?.name ?? null,
    customerName: row.work_order?.property?.customer?.name ?? null,
  }));
}
