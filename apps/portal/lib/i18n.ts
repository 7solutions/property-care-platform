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

export type PluralForms = { one: string; few: string; many: string };

/**
 * A count with the right word form. Bosnian: one for 1, 21, 31… (not 11); few for 2–4, 22–24…
 * (not 12–14); many otherwise. German and English: one for 1 only, many otherwise.
 */
export function plural(forms: PluralForms, count: number, locale: Locale = defaultLocale): string {
  if (locale !== "bs")
    return format(count === 1 ? forms.one : forms.many, { count: String(count) });
  const ten = count % 10;
  const hundred = count % 100;
  const form =
    ten === 1 && hundred !== 11
      ? forms.one
      : ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)
        ? forms.few
        : forms.many;
  return format(form, { count: String(count) });
}
