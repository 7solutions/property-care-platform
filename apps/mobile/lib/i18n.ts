import bs from "../locales/bs.json";
import de from "../locales/de.json";
import en from "../locales/en.json";

/** UI languages, Bosnian (Latin) first. All UI text lives in locales/*.json. */
export const locales = ["bs", "de", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "bs";

export type Messages = typeof bs;

const messages: Record<Locale, Messages> = { bs, de, en };

export function getMessages(locale: Locale = defaultLocale): Messages {
  return messages[locale];
}

/**
 * The UI language from the device's language (expo-localization languageCode). Serbian and
 * Croatian speakers read Bosnian (Latin) without trouble; anything else unknown gets Bosnian.
 */
export function localeFromLanguage(languageCode: string | null | undefined): Locale {
  const code = languageCode?.toLowerCase();
  if (code === "de" || code === "en") return code;
  return defaultLocale;
}

/**
 * The app's language: the user's own choice (profile, migration 0034) when there is one,
 * otherwise the phone's language.
 */
export function resolveLocale(
  choice: Locale | null | undefined,
  deviceLanguage: string | null | undefined,
): Locale {
  return choice && (locales as readonly string[]).includes(choice)
    ? choice
    : localeFromLanguage(deviceLanguage);
}
