"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  actualCostInputSchema,
  approvalDecisionInputSchema,
  evidenceContentTypes,
  evidenceMaxBytes,
  fieldErrors,
  quoteInputSchema,
  quoteLineInputSchema,
  type EvidenceContentType,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import { quoteEvidencePath } from "@/lib/quotes/paths";
import { evidenceStorage } from "@/lib/quotes/storage";
import { createClient } from "@/lib/supabase/server";

// The office's quote steps (decided 2026-12-09). Every action checks the session and the
// permission first; the writes call the quote functions of migration 0025 with the user's own
// session, so the database checks the caller, the limits and the locks, and the audit records
// the real actor.

export type QuoteErrorKey =
  | "notAllowed"
  | "notFound"
  | "locked"
  | "openQuote"
  | "replaceLatest"
  | "noLines"
  | "notOffered"
  | "emergencyLimit"
  | "phoneLimit"
  | "approver"
  | "reason"
  | "source"
  | "messageTime"
  | "evidence"
  | "alreadyDecided"
  | "notOpen"
  | "noApprovedQuote"
  | "workOrderClosed"
  | "uploadFailed"
  | "unavailable";

export type QuoteActionState =
  | { status: "idle" }
  | { status: "done"; at: number; result?: string; reapproval?: boolean }
  | { status: "error"; error?: QuoteErrorKey; fields?: Record<string, FieldErrorKey> };

const uuid = z.uuid();

const messages: [string, QuoteErrorKey][] = [
  ["already has an open quote", "openQuote"],
  ["must replace the latest approved quote", "replaceLatest"],
  ["at least one line", "noLines"],
  ["not offered in the property", "notOffered"],
  ["above the emergency limit", "emergencyLimit"],
  ["phone approval is allowed up to the emergency limit", "phoneLimit"],
  ["owner or a member with the approval right", "approver"],
  ["reason is required", "reason"],
  ["source of the written decision", "source"],
  ["time of the message", "messageTime"],
  ["at least one evidence file", "evidence"],
  ["already decided", "alreadyDecided"],
  ["no longer open", "notOpen"],
  ["Only an open quote", "notOpen"],
  ["Only a sent quote", "notOpen"],
  ["Evidence is added to a sent quote", "notOpen"],
  ["no approved quote", "noApprovedQuote"],
  ["cannot be added to this work order", "workOrderClosed"],
  ["cannot be sent for this work order", "workOrderClosed"],
  ["can no longer be changed", "workOrderClosed"],
  ["locked", "locked"],
  ["linked to a decision", "locked"],
];

function errorKey(context: string, error: { code?: string; message: string }): QuoteErrorKey {
  if (error.code === "P0002") return "notFound";
  for (const [text, key] of messages) if (error.message.includes(text)) return key;
  console.error(context, error.code ?? "", error.message);
  return "unavailable";
}

async function office() {
  const session = await getSession();
  return canAct(session, "quote.prepare") ? session : null;
}

function refresh(workOrderId?: string) {
  revalidatePath("/quotes");
  if (workOrderId) revalidatePath(`/work-orders/${workOrderId}`);
}

const done = (extra: { result?: string; reapproval?: boolean } = {}): QuoteActionState => ({
  status: "done",
  at: Date.now(),
  ...extra,
});
const failed = (
  error: QuoteErrorKey,
  fields?: Record<string, FieldErrorKey>,
): QuoteActionState => ({
  status: "error",
  error,
  fields,
});

/** "Nova ponuda": a draft for the work order (replacing the latest approved quote, if any). */
export async function createQuote(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const workOrderId = uuid.safeParse(formData.get("workOrderId"));
  const replaces = z
    .preprocess((v) => (v ? v : null), uuid.nullable())
    .safeParse(formData.get("replacesQuoteId"));
  if (!workOrderId.success || !replaces.success) return failed("notFound");
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_quote", {
    p_work_order: workOrderId.data,
    p_replaces: replaces.data,
  });
  if (error) return failed(errorKey("Quote create failed", error));
  refresh(workOrderId.data);
  return done();
}

/** Description and proposed date of a draft. */
export async function updateQuote(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const id = uuid.safeParse(formData.get("quoteId"));
  if (!id.success) return failed("notFound");
  const parsed = quoteInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return failed("notFound", fieldErrors(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_quote", {
    p_id: id.data,
    p_description: parsed.data.description,
    p_proposed_date: parsed.data.proposedDate,
  });
  if (error) return failed(errorKey("Quote update failed", error));
  refresh(String(formData.get("workOrderId") ?? ""));
  return done();
}

/** Add or change a line: from the price list (price from the list) or free. */
export async function saveQuoteLine(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const id = uuid.safeParse(formData.get("quoteId"));
  if (!id.success) return failed("notFound");
  const lineId = z
    .preprocess((v) => (v ? v : null), uuid.nullable())
    .safeParse(formData.get("lineId"));
  if (!lineId.success) return failed("notFound");
  const parsed = quoteLineInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_quote_line", {
    p_quote: id.data,
    p_line: { id: lineId.data, ...parsed.data },
  });
  if (error) return failed(errorKey("Quote line save failed", error));
  refresh(String(formData.get("workOrderId") ?? ""));
  return done();
}

export async function removeQuoteLine(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const lineId = uuid.safeParse(formData.get("lineId"));
  if (!lineId.success) return failed("notFound");
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_quote_line", { p_line: lineId.data });
  if (error) return failed(errorKey("Quote line remove failed", error));
  refresh(String(formData.get("workOrderId") ?? ""));
  return done();
}

/** "Pošalji": approved automatically within the limit, otherwise to the owner. */
export async function sendQuote(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const id = uuid.safeParse(formData.get("quoteId"));
  if (!id.success) return failed("notFound");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("send_quote", { p_id: id.data });
  if (error) return failed(errorKey("Quote send failed", error));
  refresh(String(formData.get("workOrderId") ?? ""));
  return done({ result: String(data) });
}

export async function withdrawQuote(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const id = uuid.safeParse(formData.get("quoteId"));
  if (!id.success) return failed("notFound");
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length > 500) return { status: "error", fields: { reason: "tooLong" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_quote", {
    p_id: id.data,
    p_reason: reason === "" ? null : reason,
  });
  if (error) return failed(errorKey("Quote withdraw failed", error));
  refresh(String(formData.get("workOrderId") ?? ""));
  return done();
}

/** A phone, written or emergency decision recorded by the office. */
export async function recordQuoteDecision(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  const session = await getSession();
  if (!canAct(session, "quote.recordDecision")) return failed("notAllowed");
  const id = uuid.safeParse(formData.get("quoteId"));
  if (!id.success) return failed("notFound");
  const parsed = approvalDecisionInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };
  const input = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_quote_decision", {
    p_id: id.data,
    p_decision: input.decision,
    p_channel: input.channel,
    p_member: input.channel === "emergency" ? null : input.memberId,
    p_reason: input.reason,
    p_written_source: input.channel === "written" ? input.writtenSource : null,
    p_message_at: input.channel === "written" ? input.messageAt : null,
  });
  if (error) return failed(errorKey("Quote decision failed", error));
  refresh(String(formData.get("workOrderId") ?? ""));
  return done({ result: String(data) });
}

/** The actual cost after the work; tells whether the owner must approve again. */
export async function setActualCost(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  if (!(await office())) return failed("notAllowed");
  const workOrderId = uuid.safeParse(formData.get("workOrderId"));
  if (!workOrderId.success) return failed("notFound");
  const parsed = actualCostInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_work_order_actual_cost", {
    p_id: workOrderId.data,
    p_cents: parsed.data.actualCost,
  });
  if (error) return failed(errorKey("Actual cost failed", error));
  refresh(workOrderId.data);
  return done({ reapproval: data === true });
}

// --- Evidence of written decisions (signed upload, rule 9) ------------------------------------

export type EvidenceTicket =
  | { status: "ready"; evidenceId: string; signedUrl: string }
  | { status: "error"; error: QuoteErrorKey };

const evidenceTarget = z.object({
  quoteId: z.uuid(),
  contentType: z.enum(evidenceContentTypes),
  size: z.number().int().min(1).max(evidenceMaxBytes),
});

/** The quote as the caller sees it (RLS): its property and status, or null. */
async function visibleQuote(quoteId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("quote")
    .select("id, property_id, work_order_id, status")
    .eq("id", quoteId)
    .is("deleted_at", null)
    .maybeSingle<{ id: string; property_id: string; work_order_id: string; status: string }>();
  if (error) {
    console.error("Quote read failed", error.message);
    return null;
  }
  return data;
}

/** Step 1: a signed URL for one screenshot or PDF of the owner's message. */
export async function requestEvidenceUpload(input: {
  quoteId: string;
  contentType: string;
  size: number;
}): Promise<EvidenceTicket> {
  const session = await getSession();
  if (!canAct(session, "quote.recordDecision") || !session.tenantId) {
    return { status: "error", error: "notAllowed" };
  }
  const target = evidenceTarget.safeParse(input);
  if (!target.success) return { status: "error", error: "uploadFailed" };
  const quote = await visibleQuote(target.data.quoteId);
  if (!quote) return { status: "error", error: "notFound" };
  if (quote.status !== "sent") return { status: "error", error: "notOpen" };
  const evidenceId = crypto.randomUUID();
  const path = quoteEvidencePath({
    tenantId: session.tenantId,
    propertyId: quote.property_id,
    quoteId: quote.id,
    evidenceId,
    contentType: target.data.contentType,
  });
  const ticket = await evidenceStorage().createSignedUploadUrl(path);
  if (!ticket) return { status: "error", error: "unavailable" };
  return { status: "ready", evidenceId, signedUrl: ticket.signedUrl };
}

/**
 * Step 2: the object must exist at the server-built path with an accepted type and size; only
 * then is the evidence row written (add_quote_evidence, with the user's session). Otherwise the
 * object is removed.
 */
export async function confirmEvidenceUpload(input: {
  quoteId: string;
  evidenceId: string;
  contentType: string;
}): Promise<QuoteActionState> {
  const session = await getSession();
  if (!canAct(session, "quote.recordDecision") || !session.tenantId) return failed("notAllowed");
  const parsed = z
    .object({ quoteId: z.uuid(), evidenceId: z.uuid(), contentType: z.enum(evidenceContentTypes) })
    .safeParse(input);
  if (!parsed.success) return failed("uploadFailed");
  const quote = await visibleQuote(parsed.data.quoteId);
  if (!quote) return failed("notFound");
  const contentType: EvidenceContentType = parsed.data.contentType;
  const path = quoteEvidencePath({
    tenantId: session.tenantId,
    propertyId: quote.property_id,
    quoteId: quote.id,
    evidenceId: parsed.data.evidenceId,
    contentType,
  });
  const storage = evidenceStorage();
  const object = await storage.info(path);
  if (
    !object ||
    object.size <= 0 ||
    object.size > evidenceMaxBytes ||
    object.contentType !== contentType
  ) {
    if (object) await storage.remove(path);
    return failed("uploadFailed");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_quote_evidence", {
    p_quote: quote.id,
    p_id: parsed.data.evidenceId,
    p_path: path,
    p_content_type: contentType,
    p_size_bytes: object.size,
  });
  if (error) {
    await storage.remove(path);
    return failed(errorKey("Evidence confirm failed", error));
  }
  refresh(quote.work_order_id);
  return done();
}

/** Remove evidence not yet linked to a decision (the row is kept, soft-deleted; the file goes). */
export async function removeEvidence(
  _previous: QuoteActionState,
  formData: FormData,
): Promise<QuoteActionState> {
  const session = await getSession();
  if (!canAct(session, "quote.recordDecision")) return failed("notAllowed");
  const id = uuid.safeParse(formData.get("evidenceId"));
  if (!id.success) return failed("notFound");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_quote_evidence", { p_id: id.data });
  if (error) return failed(errorKey("Evidence remove failed", error));
  if (typeof data === "string") await evidenceStorage().remove(data);
  refresh(String(formData.get("workOrderId") ?? ""));
  return done();
}
