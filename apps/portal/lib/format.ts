import { PROPERTY_TIME_ZONE } from "@pcp/shared";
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

/** A date in the office's time zone (rule 6), e.g. "8. decembar 2026." */
export function formatDate(iso: string, locale: Locale = defaultLocale): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: PROPERTY_TIME_ZONE,
  }).format(new Date(iso));
}

/** Date and time in the office's time zone, e.g. "8. decembar 2026. u 14:05". */
export function formatDateTime(iso: string, locale: Locale = defaultLocale): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: PROPERTY_TIME_ZONE,
  }).format(new Date(iso));
}
