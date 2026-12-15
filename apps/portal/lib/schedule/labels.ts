import { addDays, toDateInput } from "@pcp/shared";
import { format, type Messages } from "@/lib/i18n";

// Labels of the schedule header and grid, from plain ISO dates (no time zone involved). Dates
// are dd.mm.yyyy in every language (decided 2026-12-15).

const parts = (date: string) => {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return { year, month, day };
};

export const monthLabel = (date: string, t: Messages) => t.common.months[parts(date).month - 1]!;

/** "07.12.2026 – 13.12.2026": Monday to Sunday. */
export function weekRangeLabel(monday: string): string {
  return `${toDateInput(monday)} – ${toDateInput(addDays(monday, 6))}`;
}

/** "Pon 07.12." for a date of the week (Monday first). */
export function dayLabel(date: string, t: Messages): string {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return format(t.schedule.dayLabel, {
    day: t.common.weekdaysShort[weekday]!,
    date: toDateInput(date).slice(0, 6),
  });
}
