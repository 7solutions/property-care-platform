import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  quoteReminderState,
  quoteStatuses,
  type ApprovalChannel,
  type ApprovalDecision,
  type Currency,
  type QuoteLineKind,
  type QuoteReminderState,
  type QuoteStatus,
  type ServiceUnit,
  type WorkOrderType,
  type WrittenSource,
} from "@pcp/shared";
import { z } from "zod";
import type { Session } from "@/lib/auth/access";
import { signedInCaller } from "@/lib/reports/api";
import { ReportError } from "@/lib/reports/errors";
import type { ReportCaller } from "@/lib/reports/service";
import { evidenceStorage, type EvidenceStorage } from "./storage";

// The owners' quote API (/api/v1/quotes, decided 2026-12-09), for the owner app: list and read
// quotes, approve or reject. The caller's own token decides everything: the owner_quote views
// (migration 0025) show only sent and decided quotes of the caller's properties, without the
// cost price; public.decide_quote checks the owner or the member's approval right. aal1 is
// enough, as on the rest of the owner side. Writes are idempotent by design: repeating a
// decision returns the quote; the Idempotency-Key header is accepted and not stored.

export type OwnerQuote = {
  id: string;
  workOrderId: string;
  propertyId: string;
  workOrderType: WorkOrderType;
  status: QuoteStatus;
  currency: Currency;
  totalCents: number;
  description: string | null;
  proposedDate: string | null;
  sentAt: string;
  deadlineAt: string | null;
  withdrawnAt: string | null;
  replacesQuoteId: string | null;
  /** The caller is the owner or a member with the approval right. */
  mayDecide: boolean;
  reminder: QuoteReminderState;
};

export type OwnerQuoteDetail = OwnerQuote & {
  lines: {
    id: string;
    position: number;
    kind: QuoteLineKind;
    description: string;
    unit: ServiceUnit;
    quantityMilli: number;
    unitPriceCents: number;
    lineTotalCents: number;
    converted: boolean;
  }[];
  decision: {
    decision: ApprovalDecision;
    amountCents: number;
    currency: Currency;
    decidedAt: string;
    channel: ApprovalChannel;
    approverName: string | null;
    reason: string | null;
    writtenSource: WrittenSource | null;
    messageAt: string | null;
    evidence: { id: string; contentType: string; url: string | null }[];
  } | null;
};

/** Owners and members of a tenant, without a staff role. */
export function assertMayUseQuoteApi(session: Session) {
  if (!session.tenantId || session.staffRole) {
    throw new ReportError("forbidden", "Not allowed");
  }
}

export async function ownerCaller(request: Request): Promise<ReportCaller> {
  const caller = await signedInCaller(request);
  assertMayUseQuoteApi(caller.session);
  return caller;
}

function quoteDbError(context: string, error: { code?: string | null; message: string }) {
  const code = error.code ?? "";
  if (code === "P0002" || code === "PGRST116")
    return new ReportError("not_found", "Quote not found");
  if (code === "42501") return new ReportError("forbidden", error.message);
  if (code === "55000") return new ReportError("conflict", error.message);
  if (["22023", "22P02", "23514"].includes(code)) return new ReportError("invalid", error.message);
  console.error(context, code, error.message);
  return new ReportError("unavailable", "The service is unavailable");
}

type OwnerQuoteRow = {
  id: string;
  work_order_id: string;
  property_id: string;
  work_order_type: WorkOrderType;
  status: QuoteStatus;
  currency: Currency;
  total_cents: number;
  description: string | null;
  proposed_date: string | null;
  sent_at: string;
  deadline_at: string | null;
  withdrawn_at: string | null;
  replaces_quote_id: string | null;
  may_decide: boolean;
};

const ownerQuoteColumns =
  "id, work_order_id, property_id, work_order_type, status, currency, total_cents, description, proposed_date, sent_at, deadline_at, withdrawn_at, replaces_quote_id, may_decide";

function fromRow(row: OwnerQuoteRow, now: Date): OwnerQuote {
  return {
    id: row.id,
    workOrderId: row.work_order_id,
    propertyId: row.property_id,
    workOrderType: row.work_order_type,
    status: row.status,
    currency: row.currency,
    totalCents: row.total_cents,
    description: row.description,
    proposedDate: row.proposed_date,
    sentAt: row.sent_at,
    deadlineAt: row.deadline_at,
    withdrawnAt: row.withdrawn_at,
    replacesQuoteId: row.replaces_quote_id,
    mayDecide: row.may_decide,
    reminder: quoteReminderState({ status: row.status, deadlineAt: row.deadline_at }, now),
  };
}

export const ownerQuoteStatusSchema = z.enum(quoteStatuses).optional();

/** The caller's quotes, newest first; optionally one status. */
export async function listOwnerQuotes(
  supabase: SupabaseClient,
  status: QuoteStatus | undefined,
): Promise<{ quotes: OwnerQuote[] }> {
  let query = supabase
    .from("owner_quote")
    .select(ownerQuoteColumns)
    .order("sent_at", { ascending: false })
    .limit(200);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw quoteDbError("Owner quote list failed", error);
  const now = new Date();
  return { quotes: ((data ?? []) as OwnerQuoteRow[]).map((row) => fromRow(row, now)) };
}

/** One quote with its lines and decision; evidence links only for the caller's own quotes. */
export async function getOwnerQuote(
  supabase: SupabaseClient,
  id: string,
  storage: EvidenceStorage = evidenceStorage(),
): Promise<OwnerQuoteDetail> {
  const { data, error } = await supabase
    .from("owner_quote")
    .select(ownerQuoteColumns)
    .eq("id", id)
    .maybeSingle<OwnerQuoteRow>();
  if (error) throw quoteDbError("Owner quote read failed", error);
  if (!data) throw new ReportError("not_found", "Quote not found");
  const [lines, decisions, evidence] = await Promise.all([
    supabase
      .from("owner_quote_line")
      .select(
        "id, position, kind, description, unit, quantity_milli, unit_price_cents, line_total_cents, converted",
      )
      .eq("quote_id", id)
      .order("position"),
    supabase
      .from("owner_approval")
      .select(
        "decision, amount_cents, currency, decided_at, channel, approver_name, reason, written_source, message_at",
      )
      .eq("quote_id", id),
    supabase
      .from("owner_approval_evidence")
      .select("id, storage_path, content_type")
      .eq("quote_id", id)
      .order("created_at"),
  ]);
  for (const result of [lines, decisions, evidence]) {
    if (result.error) throw quoteDbError("Owner quote details failed", result.error);
  }
  const evidenceRows = (evidence.data ?? []) as {
    id: string;
    storage_path: string;
    content_type: string;
  }[];
  const urls = await storage.viewUrls(
    supabase,
    "owner_approval_evidence",
    evidenceRows.map((row) => row.storage_path),
  );
  const decision = (
    (decisions.data ?? []) as {
      decision: ApprovalDecision;
      amount_cents: number;
      currency: Currency;
      decided_at: string;
      channel: ApprovalChannel;
      approver_name: string | null;
      reason: string | null;
      written_source: WrittenSource | null;
      message_at: string | null;
    }[]
  )[0];
  return {
    ...fromRow(data, new Date()),
    lines: (
      (lines.data ?? []) as {
        id: string;
        position: number;
        kind: QuoteLineKind;
        description: string;
        unit: ServiceUnit;
        quantity_milli: number;
        unit_price_cents: number;
        line_total_cents: number;
        converted: boolean;
      }[]
    ).map((line) => ({
      id: line.id,
      position: line.position,
      kind: line.kind,
      description: line.description,
      unit: line.unit,
      quantityMilli: line.quantity_milli,
      unitPriceCents: line.unit_price_cents,
      lineTotalCents: line.line_total_cents,
      converted: line.converted,
    })),
    decision: decision
      ? {
          decision: decision.decision,
          amountCents: decision.amount_cents,
          currency: decision.currency,
          decidedAt: decision.decided_at,
          channel: decision.channel,
          approverName: decision.approver_name,
          reason: decision.reason,
          writtenSource: decision.written_source,
          messageAt: decision.message_at,
          evidence: evidenceRows.map((row) => ({
            id: row.id,
            contentType: row.content_type,
            url: urls.get(row.storage_path) ?? null,
          })),
        }
      : null,
  };
}

export const ownerDecisionBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

/** The device the decision came from (X-Device header of the owner app), at most 200 characters. */
export function deviceFrom(request: Request): string | null {
  const value = request.headers.get("x-device")?.trim() ?? "";
  return value === "" ? null : value.slice(0, 200);
}

/** Approve or reject; repeating the same decision returns the quote. */
export async function decideOwnerQuote(
  supabase: SupabaseClient,
  id: string,
  decision: ApprovalDecision,
  reason: string | null,
  device: string | null,
): Promise<OwnerQuoteDetail> {
  const { error } = await supabase.rpc("decide_quote", {
    p_id: id,
    p_decision: decision,
    p_reason: reason,
    p_device: device,
  });
  if (error) throw quoteDbError("Quote decision failed", error);
  return getOwnerQuote(supabase, id);
}

const uuid = z.uuid();

/** A quote id from the path; an invalid one is simply not found. */
export function quoteId(value: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new ReportError("not_found", "Quote not found");
  return parsed.data;
}
