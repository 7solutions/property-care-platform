import { describe, expect, it } from "vitest";
import bs from "../locales/bs.json";
import de from "../locales/de.json";
import en from "../locales/en.json";
import { plural } from "./i18n";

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
});

describe("plural", () => {
  const forms = { one: "{count} nalog", few: "{count} naloga", many: "{count} naloga" };
  const neraspoređen = { one: "{count} a", few: "{count} b", many: "{count} c" };

  it("follows the Bosnian rules (1, 21, 31: one; 2–4, 22–24: few; 5–20, 11–14: many)", () => {
    expect(plural(forms, 31)).toBe("31 nalog");
    expect(plural(neraspoređen, 1)).toBe("1 a");
    expect(plural(neraspoređen, 21)).toBe("21 a");
    expect(plural(neraspoređen, 11)).toBe("11 c");
    expect(plural(neraspoređen, 3)).toBe("3 b");
    expect(plural(neraspoređen, 23)).toBe("23 b");
    expect(plural(neraspoređen, 13)).toBe("13 c");
    expect(plural(neraspoređen, 5)).toBe("5 c");
    expect(plural(neraspoređen, 0)).toBe("0 c");
  });

  it("German and English: one only for 1", () => {
    expect(plural(neraspoređen, 1, "en")).toBe("1 a");
    expect(plural(neraspoređen, 21, "en")).toBe("21 c");
    expect(plural(neraspoređen, 3, "de")).toBe("3 c");
  });
});
