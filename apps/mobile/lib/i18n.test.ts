import { describe, expect, it } from "vitest";
import bs from "../locales/bs.json";
import de from "../locales/de.json";
import en from "../locales/en.json";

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
