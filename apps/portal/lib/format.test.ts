import { describe, expect, it } from "vitest";
import { countryName, formatDate, formatDateTime, languageName } from "./format";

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

describe("formatDate and formatDateTime: dd.mm.yyyy and 24 hours, whatever the language", () => {
  it("shows the day in Europe/Sarajevo, not in UTC", () => {
    expect(formatDate("2026-12-07T23:30:00Z")).toBe("08.12.2026");
  });

  it("shows a plain date (contracts, warranties) as it is", () => {
    expect(formatDate("2027-01-01")).toBe("01.01.2027");
  });

  it("never shows AM or PM", () => {
    expect(formatDateTime("2026-12-15T13:26:00Z")).toBe("15.12.2026 14:26");
    expect(formatDateTime("2026-12-15T00:05:00Z")).toBe("15.12.2026 01:05");
  });
});
