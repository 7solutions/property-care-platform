import { z } from "zod";

/**
 * Dates and times as the portal shows and reads them: always dd.mm.yyyy and a 24-hour HH:mm,
 * whatever the browser's or the operating system's locale (decided 2026-12-15, after a native
 * time input in 12-hour mode turned 2:26 PM into 02:26). Stored values stay ISO dates and UTC
 * instants (rule 6); the conversion uses the properties' zone, Europe/Sarajevo.
 */

// --- Wall clock in a time zone -----------------------------------------------------------------

const wallClock = (instant: number, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
    asUtc: Date.UTC(
      Number(get("year")),
      Number(get("month")) - 1,
      Number(get("day")),
      Number(get("hour")),
      Number(get("minute")),
      Number(get("second")),
    ),
  };
};

/** Offset of the zone from UTC at an instant, in milliseconds. */
const offsetAt = (instant: number, timeZone: string) =>
  wallClock(instant, timeZone).asUtc - Math.floor(instant / 1000) * 1000;

/**
 * A local date and time ("2026-12-08", "08:00") in a zone, as a UTC ISO string. A time skipped
 * by the change to summer time comes out an hour later; an hour that occurs twice in October
 * is taken as winter time. Forms use localDateTimeToUtc, which refuses the skipped hour.
 */
export function localToUtc(date: string, time: string, timeZone: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - offsetAt(wall, timeZone);
  // Near a daylight saving change the offset at the result may differ from the first guess.
  return new Date(wall - offsetAt(first, timeZone)).toISOString();
}

/** A UTC instant as the local date and time in a zone. */
export function utcToLocal(iso: string, timeZone: string): { date: string; time: string } {
  const { date, time } = wallClock(new Date(iso).getTime(), timeZone);
  return { date, time };
}

/** Like localToUtc, but null for a local time that does not exist (the spring change). */
export function localDateTimeToUtc(date: string, time: string, timeZone: string): string | null {
  const utc = localToUtc(date, time, timeZone);
  const back = utcToLocal(utc, timeZone);
  return back.date === date && back.time === time ? utc : null;
}

// --- Reading what was typed --------------------------------------------------------------------

const minYear = 1900;
const maxYear = 2100;
const pad = (value: number) => String(value).padStart(2, "0");

/**
 * A typed date as YYYY-MM-DD, or null. Accepts dd.mm.yyyy (leading zeros, a trailing dot and
 * spaces after the dots optional, as in "8. 3. 2027.") and ISO dates. Slashes, two-digit years
 * and digits without separators are refused: they are the browser's US order or ambiguous.
 */
export function parseDateInput(text: string): string | null {
  const value = text.trim();
  const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  const local = /^([0-9]{1,2})\.\s*([0-9]{1,2})\.\s*([0-9]{4})\.?$/.exec(value);
  let year: number, month: number, day: number;
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (local) [day, month, year] = [Number(local[1]), Number(local[2]), Number(local[3])];
  else return null;
  if (year < minYear || year > maxYear || month < 1 || month > 12 || day < 1) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * A typed time of day as HH:mm (24 hours), or null. Accepts 14:26, 14.26, 1426, 9:05, 905 and
 * 9. AM and PM are refused, never guessed.
 */
export function parseTimeInput(text: string): string | null {
  const value = text.trim();
  const match =
    /^([0-9]{1,2})(?:[:.]([0-9]{2}))?$/.exec(value) ?? /^([0-9]{1,2})([0-9]{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? "0");
  if (hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

/** A stored YYYY-MM-DD as dd.mm.yyyy for an input; anything else (typed text) unchanged. */
export function toDateInput(value: string): string {
  const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  return iso ? `${iso[3]}.${iso[2]}.${iso[1]}` : value;
}

// --- Showing -----------------------------------------------------------------------------------

/** dd.mm.yyyy of a plain date (YYYY-MM-DD, as it is) or of an instant (in the zone). */
export function formatDisplayDate(value: string, timeZone: string): string {
  const plain = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value);
  return toDateInput(plain ? value : utcToLocal(value, timeZone).date);
}

/** dd.mm.yyyy HH:mm of an instant in the zone. */
export function formatDisplayDateTime(iso: string, timeZone: string): string {
  const { date, time } = utcToLocal(iso, timeZone);
  return `${toDateInput(date)} ${time}`;
}

// --- Form fields -------------------------------------------------------------------------------

/** A date field of a portal form: typed as dd.mm.yyyy, out as YYYY-MM-DD ("invalidDate"). */
export const formDate = z.string().transform((value, ctx) => {
  const parsed = parseDateInput(value);
  if (parsed === null) {
    ctx.addIssue({ code: "custom", message: "invalidDate" });
    return z.NEVER;
  }
  return parsed;
});

/** A time field of a portal form: typed in 24 hours, out as HH:mm ("invalidTime"). */
export const formTime = z.string().transform((value, ctx) => {
  const parsed = parseTimeInput(value);
  if (parsed === null) {
    ctx.addIssue({ code: "custom", message: "invalidTime" });
    return z.NEVER;
  }
  return parsed;
});
