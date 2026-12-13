import { PROPERTY_TIME_ZONE, utcToLocal, type FieldOrderSummary } from "@pcp/shared";
import type { Locale } from "./i18n";

const intlLocale: Record<Locale, string> = { bs: "bs-Latn-BA", de: "de-DE", en: "en-GB" };

/** "08:00–10:00" in the properties' time zone; null when the order has no window yet. */
export function formatWindow(
  from: string | null,
  to: string | null,
  timeZone: string = PROPERTY_TIME_ZONE,
): string | null {
  if (!from) return null;
  const start = utcToLocal(from, timeZone).time;
  return to ? `${start}–${utcToLocal(to, timeZone).time}` : start;
}

/** A day heading such as "četvrtak, 10. 12." for a local date (YYYY-MM-DD). */
export function formatDay(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    weekday: "long",
    day: "numeric",
    month: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

/** The local date of an instant, e.g. for an order outside today ("10. 12."). */
export function formatShortDate(iso: string, locale: Locale, timeZone = PROPERTY_TIME_ZONE) {
  return formatDay(utcToLocal(iso, timeZone).date, locale);
}

/** A scheduled order whose window has ended (or, without an end, started) before now. */
export function isOverdue(order: FieldOrderSummary, now: Date): boolean {
  if (order.status !== "scheduled") return false;
  const end = order.windowTo ?? order.windowFrom;
  return end !== null && Date.parse(end) < now.getTime();
}

/** Replaces {name} placeholders in a translated text. */
export function interpolate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

type Place = {
  latitude: number | null;
  longitude: number | null;
  street: string;
  postalCode?: string | null;
  city: string;
};

/**
 * Turn-by-turn navigation: a Google Maps directions link, which opens the Maps app on Android
 * (and the browser or Google Maps on iOS). Coordinates when known, otherwise the address.
 */
export function navigationUrl(place: Place): string {
  const destination =
    place.latitude !== null && place.longitude !== null
      ? `${place.latitude},${place.longitude}`
      : [place.street, [place.postalCode, place.city].filter(Boolean).join(" ")]
          .filter(Boolean)
          .join(", ");
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

/** tel: link for a phone number as typed by the office; null when there is no number. */
export function telUrl(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  if (digits.length < 3) return null;
  if (trimmed.startsWith("00")) return `tel:+${digits.slice(2)}`;
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}
