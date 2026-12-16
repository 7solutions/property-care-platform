import type { AnswerResult, FindingUrgency } from "@pcp/shared";
import type { AnswerDraft } from "./store";

/** Orders the technician may still work on; the server shows access details and history only for these. */
export function isOrderOpen(status: string): boolean {
  return status === "scheduled" || status === "in_progress";
}

/**
 * The answer a checklist card saves after a change (the result chosen, the typed note, and the
 * stored answer's urgency and "resolved on site" unless changed). An issue needs its note, so
 * null means "nothing to save yet". An issue without urgency is "normal"; other results have
 * none.
 */
export function nextAnswer(
  card: {
    itemId: string;
    roomId: string | null;
    result: AnswerResult | null;
    note: string;
    saved: AnswerDraft | null;
  },
  change: Partial<AnswerDraft>,
): AnswerDraft | null {
  const next: AnswerDraft = {
    itemId: card.itemId,
    roomId: card.roomId,
    result: card.result ?? "ok",
    note: card.note.trim() || null,
    urgency: card.saved?.urgency ?? null,
    resolvedOnSite: card.saved?.resolvedOnSite ?? false,
    ...change,
  };
  if (next.result === "issue") {
    if (!next.note) return null;
    next.urgency = next.urgency ?? "normal";
  } else {
    next.urgency = null;
    next.resolvedOnSite = false;
  }
  return next;
}

/**
 * Choosing "Hitno" (urgent) asks the technician to call the office at once (FA-32): when the
 * finding becomes urgent, not again while it stays urgent.
 */
export function asksForUrgentCall(saved: AnswerDraft | null, urgency: FindingUrgency): boolean {
  return urgency === "urgent" && saved?.urgency !== "urgent";
}
