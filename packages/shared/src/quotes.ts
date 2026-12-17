import { z } from "zod";
import { centsField, maxAmountCents, serviceUnits } from "./contracts";
import { optional, requiredText, text } from "./fields";
import { divideRounded } from "./money";
import { formDate, formTime, localDateTimeToUtc } from "./date-input";

/**
 * Quotes and approvals (docs/fsd.md §4.2, §8; decided 2026-12-09). The office prepares a quote
 * for a work order; when it is sent, a quote within the contract's limit without "requires
 * approval" items is approved automatically, everything else waits for the owner. The office
 * records decisions given by phone (up to the emergency limit), in writing (with evidence) and
 * emergencies; owners decide in the app. The database applies the same rules (migration 0024);
 * these helpers are for forms and display.
 */

export const quoteStatuses = ["draft", "sent", "approved", "rejected", "withdrawn"] as const;
export type QuoteStatus = (typeof quoteStatuses)[number];

export const quoteLineKinds = ["material", "labour", "call_out", "subcontractor", "other"] as const;
export type QuoteLineKind = (typeof quoteLineKinds)[number];

export const approvalDecisions = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof approvalDecisions)[number];

/**
 * app: the owner or a member with the approval right in the owner app; auto: within the limit;
 * phone and written: recorded by the office for the owner's side; emergency: decided by the
 * office alone, up to the emergency limit.
 */
export const approvalChannels = ["app", "phone", "auto", "emergency", "written"] as const;
export type ApprovalChannel = (typeof approvalChannels)[number];

/** Channels the office records in the portal. */
export const officeDecisionChannels = ["phone", "written", "emergency"] as const;
export type OfficeDecisionChannel = (typeof officeDecisionChannels)[number];

export const writtenSources = ["email", "whatsapp", "sms"] as const;
export type WrittenSource = (typeof writtenSources)[number];

/** Evidence of a written approval: screenshots or PDFs, in their own private bucket. */
export const evidenceBucket = "approval-evidence";
export const evidenceContentTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export type EvidenceContentType = (typeof evidenceContentTypes)[number];
export const evidenceMaxBytes = 10 * 1024 * 1024;
export const evidenceExtension: Record<EvidenceContentType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/** Limits the database enforces too. */
export const maxQuantityMilli = 100_000_000; // 100.000 units
export const maxQuoteLines = 100;
export const reasonMaxLength = 500;

function assertWholeNonNegative(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative whole number, got ${value}`);
  }
}

/**
 * A line's total in cents: quantity (thousandths) × unit price (cents) / 1000, rounded half up
 * with the one money rounding helper. The database computes the stored value with
 * app.round_money; tests compare both.
 */
export function lineTotalCents(quantityMilli: number, unitPriceCents: number): number {
  assertWholeNonNegative(quantityMilli, "quantityMilli");
  assertWholeNonNegative(unitPriceCents, "unitPriceCents");
  return Number(divideRounded(BigInt(quantityMilli) * BigInt(unitPriceCents), 1000n));
}

/** The quote's total: the sum of its rounded line totals. */
export function quoteTotalCents(
  lines: readonly { quantityMilli: number; unitPriceCents: number }[],
): number {
  return lines.reduce(
    (sum, line) => sum + lineTotalCents(line.quantityMilli, line.unitPriceCents),
    0,
  );
}

/**
 * Where a quote goes when sent: approved automatically when the total is within the limit (the
 * limit itself included) and no item requires approval; otherwise to the owner. A replacement
 * quote (re-approval after the actual cost) always goes to the owner. Without an active contract
 * the limit is 0.
 */
export function quoteRoute(input: {
  totalCents: number;
  limitCents: number;
  requiresApproval: boolean;
  isReplacement: boolean;
}): "auto" | "owner" {
  return !input.isReplacement && !input.requiresApproval && input.totalCents <= input.limitCents
    ? "auto"
    : "owner";
}

/** Phone approvals and emergencies are allowed up to and including the emergency limit. */
export const withinEmergencyLimit = (totalCents: number, emergencyLimitCents: number) =>
  totalCents <= emergencyLimitCents;

/**
 * Re-approval (decided 2026-12-09): needed when the actual cost is more than 10 % above the
 * approved total, and when an automatically approved quote ends above the contract's limit
 * (its snapshot when sent), even under +10 %. Compared in whole numbers: actual × 100 >
 * approved × 110, so 10 % of an odd amount is never rounded.
 */
export function needsReapproval(input: {
  actualCents: number | null;
  approvedTotalCents: number;
  approvedChannel: ApprovalChannel;
  limitCents: number | null;
}): boolean {
  const { actualCents } = input;
  if (actualCents === null) return false;
  if (BigInt(actualCents) * 100n > BigInt(input.approvedTotalCents) * 110n) return true;
  return (
    input.approvedChannel === "auto" && input.limitCents !== null && actualCents > input.limitCents
  );
}

/** The owner, or a family member with the owner's approval right (customer_member.can_approve). */
export const maySelectAsApprover = (member: { role: "owner" | "member"; canApprove: boolean }) =>
  member.role === "owner" || member.canApprove;

export type QuoteReminderState = "none" | "waiting" | "reminder_due" | "overdue";

/**
 * Quotes do not expire (decided 2026-12-09): the deadline drives reminders only. 24 hours
 * before it the owner is reminded, at the deadline the dispatcher is alerted; the quote stays
 * open until decided or withdrawn. Until notifications exist the portal list shows the state.
 * Since 2026-12-17 the scheduled job records both moments on the quote (owner_reminder_at,
 * dispatcher_alert_at); a recorded state counts, the clock covers the time until the next run.
 */
export function quoteReminderState(
  quote: {
    status: QuoteStatus;
    deadlineAt: string | null;
    ownerReminderAt?: string | null;
    dispatcherAlertAt?: string | null;
  },
  now: Date = new Date(),
): QuoteReminderState {
  if (quote.status !== "sent" || quote.deadlineAt === null) return "none";
  if (quote.dispatcherAlertAt) return "overdue";
  if (quote.ownerReminderAt && now.getTime() < new Date(quote.deadlineAt).getTime()) {
    return "reminder_due";
  }
  const deadline = new Date(quote.deadlineAt).getTime();
  if (now.getTime() >= deadline) return "overdue";
  if (now.getTime() >= deadline - 24 * 60 * 60 * 1000) return "reminder_due";
  return "waiting";
}

// --- Form schemas -------------------------------------------------------------------------------

const quantityPattern = /^(?:[0-9]{1,3}(?:\.[0-9]{3})+|[0-9]+)(?:,[0-9]{1,3})?$/;

/** A quantity in the Bosnian format with up to three decimals ("1,5", "0,125"), as thousandths. */
export const quantityField = z
  .string({ error: "required" })
  .trim()
  .min(1, { error: "required" })
  .regex(quantityPattern, { error: "invalidNumber" })
  .refine((value) => value.split(",")[0]!.replace(/\./g, "").length <= 9, {
    error: "outOfRange",
  })
  .transform((value) => {
    const [whole, fraction = ""] = value.split(",");
    return Number(whole!.replace(/\./g, "")) * 1000 + Number(fraction.padEnd(3, "0"));
  })
  .refine((milli) => milli >= 1 && milli <= maxQuantityMilli, { error: "outOfRange" });

const optionalCents = optional(centsField(0, maxAmountCents));
const optionalUuid = optional(z.uuid({ error: "invalid" }));

/** A quote's own fields (draft). */
export const quoteInputSchema = z.object({
  description: optional(text(2000)),
  proposedDate: optional(formDate),
});
export type QuoteInput = z.output<typeof quoteInputSchema>;

/**
 * A line: either from the price list (price, unit and name come from the list for the
 * property's area) or a free line with description, unit and price.
 */
export const quoteLineInputSchema = z
  .object({
    kind: z.enum(quoteLineKinds, { error: "invalid" }),
    catalogItemId: optionalUuid.optional().transform((value) => value ?? null),
    description: optional(text(500))
      .optional()
      .transform((value) => value ?? null),
    unit: optional(z.enum(serviceUnits, { error: "invalid" }))
      .optional()
      .transform((value) => value ?? null),
    quantity: quantityField,
    unitPrice: optionalCents.optional().transform((value) => value ?? null),
    costPrice: optionalCents.optional().transform((value) => value ?? null),
    requiresApproval: z
      .preprocess((value) => value === true || value === "on" || value === "true", z.boolean())
      .optional()
      .transform((value) => value ?? false),
  })
  .superRefine((value, ctx) => {
    if (value.catalogItemId !== null) return;
    if (value.description === null) {
      ctx.addIssue({ code: "custom", path: ["description"], message: "required" });
    }
    if (value.unit === null) ctx.addIssue({ code: "custom", path: ["unit"], message: "required" });
    if (value.unitPrice === null) {
      ctx.addIssue({ code: "custom", path: ["unitPrice"], message: "required" });
    }
  })
  .transform((value) => ({
    kind: value.kind,
    catalogItemId: value.catalogItemId,
    description: value.catalogItemId === null ? value.description : null,
    unit: value.catalogItemId === null ? value.unit : null,
    quantityMilli: value.quantity,
    unitPriceCents: value.catalogItemId === null ? value.unitPrice : null,
    costPriceCents: value.costPrice,
    requiresApproval: value.requiresApproval,
  }));
export type QuoteLineInput = z.output<typeof quoteLineInputSchema>;

const PROPERTY_ZONE = "Europe/Sarajevo";

/**
 * A decision the office records (decided 2026-12-09): phone (owner's side named, approvals up to
 * the emergency limit), written (owner's side, source, time of the message, at least one
 * evidence file, no upper limit) or emergency (approval only, reason required, up to the
 * emergency limit). Rejections always need a reason. The database checks the limits.
 */
export const approvalDecisionInputSchema = z
  .object({
    channel: z.enum(officeDecisionChannels, { error: "invalid" }),
    decision: z.enum(approvalDecisions, { error: "invalid" }),
    memberId: optionalUuid.optional().transform((value) => value ?? null),
    reason: optional(text(reasonMaxLength))
      .optional()
      .transform((value) => value ?? null),
    writtenSource: optional(z.enum(writtenSources, { error: "invalid" }))
      .optional()
      .transform((value) => value ?? null),
    // The time of the owner's message: dd.mm.yyyy and a 24-hour time in Sarajevo.
    messageDate: optional(formDate)
      .optional()
      .transform((value) => value ?? null),
    messageTime: optional(formTime)
      .optional()
      .transform((value) => value ?? null),
  })
  .superRefine((value, ctx) => {
    const need = (field: string) =>
      ctx.addIssue({ code: "custom", path: [field], message: "required" });
    if (value.channel === "emergency") {
      if (value.decision !== "approved") {
        ctx.addIssue({ code: "custom", path: ["decision"], message: "invalid" });
      }
      if (value.reason === null) need("reason");
      return;
    }
    if (value.memberId === null) need("memberId");
    if (value.decision === "rejected" && value.reason === null) need("reason");
    if (value.channel === "written") {
      if (value.writtenSource === null) need("writtenSource");
      if (value.messageDate === null) need("messageDate");
      if (value.messageTime === null) need("messageTime");
      if (
        typeof value.messageDate === "string" &&
        typeof value.messageTime === "string" &&
        localDateTimeToUtc(value.messageDate, value.messageTime, PROPERTY_ZONE) === null
      ) {
        // A time skipped by the change to summer time does not exist.
        ctx.addIssue({ code: "custom", path: ["messageTime"], message: "invalidTime" });
      }
    }
  })
  .transform(({ messageDate, messageTime, ...rest }) => ({
    ...rest,
    messageAt:
      rest.channel === "written" && messageDate !== null && messageTime !== null
        ? localDateTimeToUtc(messageDate, messageTime, PROPERTY_ZONE)
        : null,
  }));
export type ApprovalDecisionInput = z.output<typeof approvalDecisionInputSchema>;

/** The actual cost recorded after the work, in the quote's currency. */
export const actualCostInputSchema = z.object({ actualCost: centsField(0, maxAmountCents) });

/** An owner's decision through the API: a rejection may carry a reason. */
export const ownerDecisionSchema = z.object({
  reason: z.string().trim().max(reasonMaxLength).optional(),
});

export const requiredReason = requiredText(reasonMaxLength);
