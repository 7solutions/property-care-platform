import { describe, expect, it } from "vitest";
import bs from "../locales/bs.json";
import de from "../locales/de.json";
import en from "../locales/en.json";
import { localeFromLanguage } from "./i18n";

function keys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe("locales", () => {
  it("have the same keys in every language", () => {
    const expected = keys(bs).sort();
    expect(keys(de).sort()).toEqual(expected);
    expect(keys(en).sort()).toEqual(expected);
  });

  it("have no empty texts", () => {
    for (const messages of [bs, de, en]) {
      const empty = keys(messages).filter((key) => {
        const value = key.split(".").reduce<unknown>((o, k) => (o as never)[k], messages);
        return typeof value === "string" && value.trim() === "";
      });
      expect(empty).toEqual([]);
    }
  });
});

describe("localeFromLanguage", () => {
  it("follows the device language, Bosnian otherwise", () => {
    expect(localeFromLanguage("de")).toBe("de");
    expect(localeFromLanguage("EN")).toBe("en");
    expect(localeFromLanguage("bs")).toBe("bs");
    expect(localeFromLanguage("sr")).toBe("bs");
    expect(localeFromLanguage("fr")).toBe("bs");
    expect(localeFromLanguage(null)).toBe("bs");
  });
});
