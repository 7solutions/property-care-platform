import { describe, expect, it } from "vitest";
import { countryName, formatDate, languageName } from "./format";

describe("display names", () => {
  it("names countries and languages in Bosnian", () => {
    expect(countryName("DE")).toBe("Njemačka");
    expect(countryName("CH")).toBe("Švicarska");
    expect(languageName("de")).toBe("njemački");
    expect(languageName("bs")).toBe("bosanski");
  });

  it("returns the value itself for an invalid code instead of failing", () => {
    expect(countryName("1A")).toBe("1A");
  });
});

describe("formatDate", () => {
  it("shows the day in Europe/Sarajevo, not in UTC", () => {
    expect(formatDate("2026-12-07T23:30:00Z")).toBe("8. decembar 2026.");
  });
});
