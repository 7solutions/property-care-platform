import { afterEach, describe, expect, it } from "vitest";
import {
  dayPickerLocale,
  inputFromPickerDate,
  nearestTimeOption,
  pickerDateFromInput,
  pickerToday,
  timeOptions,
} from "./date-picker";

// The calendar (react-day-picker) works with Date objects in the browser's own time zone. The
// office's browser may be set to any zone, and days around a DST change start at odd hours (in
// Santiago the clock jumps from 23:59 to 01:00, so midnight does not exist on that day).
const zones = ["Europe/Sarajevo", "America/New_York", "America/Santiago", "Pacific/Auckland"];
const original = process.env.TZ;
afterEach(() => {
  process.env.TZ = original;
});

describe.each(zones)("calendar dates with the browser in %s", (zone) => {
  it("writes the picked day as dd.mm.yyyy, whatever hour the day starts at", () => {
    process.env.TZ = zone;
    // react-day-picker hands over the start of the day (local midnight, or 01:00 after a gap).
    expect(inputFromPickerDate(new Date(2027, 2, 28))).toBe("28.03.2027");
    expect(inputFromPickerDate(new Date(2027, 9, 31))).toBe("31.10.2027");
    expect(inputFromPickerDate(new Date(2027, 8, 5))).toBe("05.09.2027");
    expect(inputFromPickerDate(new Date(2027, 3, 4))).toBe("04.04.2027");
    expect(inputFromPickerDate(new Date(2026, 11, 31, 23, 59))).toBe("31.12.2026");
    expect(inputFromPickerDate(new Date(2027, 0, 1, 0, 0))).toBe("01.01.2027");
  });

  it("opens the calendar on the day typed in the field (round trip)", () => {
    process.env.TZ = zone;
    for (const text of ["28.03.2027", "31.10.2027", "05.09.2027", "29.02.2028", "1.1.2027"]) {
      const date = pickerDateFromInput(text)!;
      expect(inputFromPickerDate(date)).toBe(text === "1.1.2027" ? "01.01.2027" : text);
      // Noon: never in a skipped hour, so the calendar shows the same day.
      expect(date.getHours()).toBe(12);
    }
  });

  it("marks today's date in Sarajevo, not in the browser's zone", () => {
    process.env.TZ = zone;
    // 23:30 UTC on 31.12.2026 is already 01.01.2027 in Sarajevo.
    expect(inputFromPickerDate(pickerToday(new Date("2026-12-31T23:30:00Z")))).toBe("01.01.2027");
    expect(inputFromPickerDate(pickerToday(new Date("2027-03-28T00:30:00Z")))).toBe("28.03.2027");
  });
});

describe("pickerDateFromInput", () => {
  it("has no day for empty or invalid text, so the calendar opens on today", () => {
    expect(pickerDateFromInput("")).toBeUndefined();
    expect(pickerDateFromInput("31.02.2027")).toBeUndefined();
    expect(pickerDateFromInput("12/15/2026")).toBeUndefined();
  });
});

describe("time options", () => {
  it("are every 15 minutes from 00:00 to 23:45 on a 24-hour clock", () => {
    expect(timeOptions).toHaveLength(96);
    expect(timeOptions[0]).toBe("00:00");
    expect(timeOptions[1]).toBe("00:15");
    expect(timeOptions[57]).toBe("14:15");
    expect(timeOptions.at(-1)).toBe("23:45");
    expect(timeOptions.every((time) => /^([01][0-9]|2[0-3]):(00|15|30|45)$/.test(time))).toBe(true);
  });

  it("the list opens at the typed time or the step before it", () => {
    expect(nearestTimeOption("14:26")).toBe("14:15");
    expect(nearestTimeOption("1430")).toBe("14:30");
    expect(nearestTimeOption("23:59")).toBe("23:45");
    expect(nearestTimeOption("")).toBeNull();
    expect(nearestTimeOption("2:26 PM")).toBeNull();
  });
});

describe("dayPickerLocale", () => {
  it("names months and weekdays in the UI language, weeks from Monday", () => {
    expect(dayPickerLocale("bs").code).toBe("bs");
    expect(dayPickerLocale("de").code).toBe("de");
    expect(dayPickerLocale("en").code).toBe("en-GB");
    expect(dayPickerLocale("en").options?.weekStartsOn).toBe(1);
  });
});
