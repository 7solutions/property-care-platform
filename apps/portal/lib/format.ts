import { formatDisplayDate, formatDisplayDateTime, PROPERTY_TIME_ZONE } from "@pcp/shared";
import { defaultLocale, type Locale } from "./i18n";

// Country and language names come from the runtime's ICU data, so no list is translated by hand.

export function countryName(code: string, locale: Locale = defaultLocale): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region", fallback: "code" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function languageName(code: string, locale: Locale = defaultLocale): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language", fallback: "code" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** A date (plain or an instant, in the office's time zone, rule 6) as dd.mm.yyyy in every language. */
export function formatDate(value: string): string {
  return formatDisplayDate(value, PROPERTY_TIME_ZONE);
}

/** Date and time in the office's time zone, dd.mm.yyyy HH:mm (24 hours) in every language. */
export function formatDateTime(iso: string): string {
  return formatDisplayDateTime(iso, PROPERTY_TIME_ZONE);
}
