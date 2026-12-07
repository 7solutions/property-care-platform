import { addDays } from "@pcp/shared";
import { format, type Messages } from "@/lib/i18n";

// Labels of the schedule header and grid, from plain ISO dates (no time zone involved).

const parts = (date: string) => {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return { year, month, day };
};

export const monthLabel = (date: string, t: Messages) => t.common.months[parts(date).month - 1]!;

/** "7.–13. decembar 2026", or "28. decembar – 3. januar 2027" across months. */
export function weekRangeLabel(monday: string, t: Messages): string {
  const from = parts(monday);
  const sunday = addDays(monday, 6);
  const to = parts(sunday);
  if (from.month === to.month) {
    return format(t.schedule.weekSame, {
      from: String(from.day),
      to: String(to.day),
      month: monthLabel(monday, t),
      year: String(to.year),
    });
  }
  return format(t.schedule.weekSplit, {
    from: String(from.day),
    fromMonth: monthLabel(monday, t),
    to: String(to.day),
    toMonth: monthLabel(sunday, t),
    year: String(to.year),
  });
}

/** "Pon 7." for a date of the week (Monday first). */
export function dayLabel(date: string, t: Messages): string {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return format(t.schedule.dayLabel, {
    day: t.common.weekdaysShort[weekday]!,
    date: String(parts(date).day),
  });
}
