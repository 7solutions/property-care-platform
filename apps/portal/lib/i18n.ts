import bs from "@/locales/bs.json";
import de from "@/locales/de.json";
import en from "@/locales/en.json";

/** UI languages, Bosnian (Latin) first. All UI text lives in locales/*.json. */
export const locales = ["bs", "de", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "bs";

export type Messages = typeof bs;

const messages: Record<Locale, Messages> = { bs, de, en };

export function getMessages(locale: Locale = defaultLocale): Messages {
  return messages[locale];
}

/** Fill {placeholders} in a translation. */
export function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}
