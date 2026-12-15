import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  formatDisplayDate,
  formatDisplayDateTime,
  formDate,
  formTime,
  localDateTimeToUtc,
  parseDateInput,
  parseTimeInput,
  toDateInput,
} from "./date-input";

const tz = "Europe/Sarajevo";

describe("parseDateInput", () => {
  it("reads dd.mm.yyyy, with or without leading zeros, a trailing dot or spaces", () => {
    expect(parseDateInput("15.12.2026")).toBe("2026-12-15");
    expect(parseDateInput("8.3.2027")).toBe("2027-03-08");
    expect(parseDateInput("08.03.2027.")).toBe("2027-03-08");
    expect(parseDateInput(" 8. 3. 2027. ")).toBe("2027-03-08");
  });

  it("still accepts ISO dates (values stored and passed back by the app)", () => {
    expect(parseDateInput("2026-12-15")).toBe("2026-12-15");
  });

  it("checks the calendar, leap years included", () => {
    expect(parseDateInput("29.02.2028")).toBe("2028-02-29");
    expect(parseDateInput("29.02.2027")).toBeNull();
    expect(parseDateInput("31.04.2027")).toBeNull();
    expect(parseDateInput("00.01.2027")).toBeNull();
    expect(parseDateInput("10.13.2027")).toBeNull();
    expect(parseDateInput("2027-02-30")).toBeNull();
  });

  it("refuses the browser's US order and other ambiguous forms instead of guessing", () => {
    expect(parseDateInput("12/15/2026")).toBeNull();
    expect(parseDateInput("03/04/2027")).toBeNull();
    expect(parseDateInput("15.12.26")).toBeNull();
    expect(parseDateInput("15122026")).toBeNull();
    expect(parseDateInput("")).toBeNull();
    expect(parseDateInput("sutra")).toBeNull();
    expect(parseDateInput("01.01.1899")).toBeNull();
    expect(parseDateInput("01.01.2101")).toBeNull();
  });
});

describe("parseTimeInput", () => {
  it("reads 24-hour times in the usual ways", () => {
    expect(parseTimeInput("14:26")).toBe("14:26");
    expect(parseTimeInput("14.26")).toBe("14:26");
    expect(parseTimeInput("1426")).toBe("14:26");
    expect(parseTimeInput("9:05")).toBe("09:05");
    expect(parseTimeInput("905")).toBe("09:05");
    expect(parseTimeInput("9")).toBe("09:00");
    expect(parseTimeInput("00:00")).toBe("00:00");
    expect(parseTimeInput(" 23:59 ")).toBe("23:59");
  });

  it("refuses 12-hour times, so 2:26 PM can never become 02:26", () => {
    expect(parseTimeInput("2:26 PM")).toBeNull();
    expect(parseTimeInput("02:26 AM")).toBeNull();
    expect(parseTimeInput("2:26pm")).toBeNull();
  });

  it("refuses times that do not exist", () => {
    expect(parseTimeInput("24:00")).toBeNull();
    expect(parseTimeInput("12:60")).toBeNull();
    expect(parseTimeInput("14:26:00")).toBeNull();
    expect(parseTimeInput("")).toBeNull();
    expect(parseTimeInput("14:2")).toBeNull();
  });
});

describe("toDateInput", () => {
  it("shows a stored date as dd.mm.yyyy and leaves typed text alone", () => {
    expect(toDateInput("2026-12-08")).toBe("08.12.2026");
    expect(toDateInput("8.12.2026")).toBe("8.12.2026");
    expect(toDateInput("")).toBe("");
  });
});

describe("localDateTimeToUtc (Europe/Sarajevo)", () => {
  it("converts the time the office typed, the case that went wrong", () => {
    expect(localDateTimeToUtc("2026-12-15", "14:26", tz)).toBe("2026-12-15T13:26:00.000Z");
  });

  it("crosses midnight into the previous UTC day", () => {
    expect(localDateTimeToUtc("2027-01-01", "00:30", tz)).toBe("2026-12-31T23:30:00.000Z");
    expect(localDateTimeToUtc("2027-07-01", "00:30", tz)).toBe("2027-06-30T22:30:00.000Z");
    expect(localDateTimeToUtc("2026-12-31", "23:59", tz)).toBe("2026-12-31T22:59:00.000Z");
  });

  it("uses summer time after the change in March and winter time after October", () => {
    expect(localDateTimeToUtc("2027-03-27", "08:00", tz)).toBe("2027-03-27T07:00:00.000Z");
    expect(localDateTimeToUtc("2027-03-28", "08:00", tz)).toBe("2027-03-28T06:00:00.000Z");
    expect(localDateTimeToUtc("2027-03-28", "01:59", tz)).toBe("2027-03-28T00:59:00.000Z");
    expect(localDateTimeToUtc("2027-03-28", "03:00", tz)).toBe("2027-03-28T01:00:00.000Z");
    expect(localDateTimeToUtc("2027-10-31", "08:00", tz)).toBe("2027-10-31T07:00:00.000Z");
  });

  it("refuses a time skipped by the change to summer time", () => {
    expect(localDateTimeToUtc("2027-03-28", "02:00", tz)).toBeNull();
    expect(localDateTimeToUtc("2027-03-28", "02:30", tz)).toBeNull();
  });

  it("takes the hour that occurs twice in October as winter time (the later one)", () => {
    expect(localDateTimeToUtc("2027-10-31", "02:30", tz)).toBe("2027-10-31T01:30:00.000Z");
  });
});

describe("display", () => {
  it("shows dates as dd.mm.yyyy in Sarajevo time, also for plain dates", () => {
    expect(formatDisplayDate("2026-12-07T23:30:00Z", tz)).toBe("08.12.2026");
    expect(formatDisplayDate("2026-12-08", tz)).toBe("08.12.2026");
    expect(formatDisplayDate("2027-06-30T22:30:00Z", tz)).toBe("01.07.2027");
  });

  it("shows date and time with a 24-hour clock", () => {
    expect(formatDisplayDateTime("2026-12-15T13:26:00Z", tz)).toBe("15.12.2026 14:26");
    expect(formatDisplayDateTime("2026-12-31T23:30:00Z", tz)).toBe("01.01.2027 00:30");
    expect(formatDisplayDateTime("2027-03-28T01:00:00Z", tz)).toBe("28.03.2027 03:00");
    expect(formatDisplayDateTime("2027-10-31T00:30:00Z", tz)).toBe("31.10.2027 02:30");
    expect(formatDisplayDateTime("2027-10-31T01:30:00Z", tz)).toBe("31.10.2027 02:30");
  });
});

describe("form fields", () => {
  const schema = z.object({ date: formDate, time: formTime });

  it("turn typed text into ISO date and HH:mm", () => {
    expect(schema.parse({ date: "15.12.2026", time: "1426" })).toEqual({
      date: "2026-12-15",
      time: "14:26",
    });
  });

  it("report invalidDate and invalidTime keys", () => {
    const result = schema.safeParse({ date: "31.02.2027", time: "2:26 PM" });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((issue) => [issue.path[0], issue.message])).toEqual([
      ["date", "invalidDate"],
      ["time", "invalidTime"],
    ]);
  });
});
