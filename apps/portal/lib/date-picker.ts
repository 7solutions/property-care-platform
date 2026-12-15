import { parseDateInput, parseTimeInput, PROPERTY_TIME_ZONE, todayIn } from "@pcp/shared";
import { bs, de, enGB } from "react-day-picker/locale";
import type { Locale } from "./i18n";

// The bridge between the date and time fields (dd.mm.yyyy, 24-hour HH:mm) and the pickers next
// to them (decided 2026-12-15). react-day-picker works with Date objects in the browser's time
// zone; a calendar day is read from the Date's local year, month and day, never through UTC, so
// the day shown is the day written whatever zone the browser is set to and on DST days.

const pad = (value: number) => String(value).padStart(2, "0");

/** The calendar day picked, as the field shows it (dd.mm.yyyy). */
export function inputFromPickerDate(date: Date): string {
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/** A local Date at noon (never in a skipped hour) for a YYYY-MM-DD day. */
const noonOf = (isoDate: string) => {
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day, 12);
};

/** The day typed in the field, for the calendar to open on; undefined when there is none. */
export function pickerDateFromInput(text: string): Date | undefined {
  const parsed = parseDateInput(text);
  return parsed ? noonOf(parsed) : undefined;
}

/** Today in the properties' zone (Europe/Sarajevo), for the calendar's "today" mark. */
export function pickerToday(now: Date = new Date()): Date {
  return noonOf(todayIn(PROPERTY_TIME_ZONE, now));
}

/** 00:00 to 23:45 in 15-minute steps. */
export const timeOptions: readonly string[] = Array.from(
  { length: 96 },
  (_, index) => `${pad(Math.floor(index / 4))}:${pad((index % 4) * 15)}`,
);

/** The step at or before a typed time (where the list opens), or null for no valid time. */
export function nearestTimeOption(text: string): string | null {
  const parsed = parseTimeInput(text);
  if (!parsed) return null;
  const [hour, minute] = parsed.split(":").map(Number) as [number, number];
  return `${pad(hour)}:${pad(Math.floor(minute / 15) * 15)}`;
}

/** Month and weekday names in the UI language; every locale starts the week on Monday. */
export function dayPickerLocale(locale: Locale) {
  const base = { bs, de, en: enGB }[locale];
  return { ...base, options: { ...base.options, weekStartsOn: 1 as const } };
}
