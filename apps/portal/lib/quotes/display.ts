import type { QuoteReminderState, QuoteStatus } from "@pcp/shared";
import type { PillTone } from "@/components/layout/status-pill";

/** Pill tones for quote statuses; the word is always shown with the colour. */
export const quoteStatusTone: Record<QuoteStatus, PillTone> = {
  draft: "neutral",
  sent: "warning",
  approved: "brand",
  rejected: "danger",
  withdrawn: "neutral",
};

/** Reminder states of a sent quote (no notifications yet: the list shows them). */
export const reminderTone: Record<Exclude<QuoteReminderState, "none">, PillTone> = {
  waiting: "info",
  reminder_due: "warning",
  overdue: "danger",
};
