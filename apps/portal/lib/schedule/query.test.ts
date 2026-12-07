import { describe, expect, it } from "vitest";
import { parseScheduleQuery, scheduleHref } from "./query";

describe("parseScheduleQuery: the week shown, from ?week=", () => {
  it("any date of a week opens that week (Monday)", () => {
    expect(parseScheduleQuery({ week: "2026-12-10" }, "2026-12-01")).toEqual({
      weekStart: "2026-12-07",
    });
  });

  it("without or with a wrong value: the week of today", () => {
    expect(parseScheduleQuery({}, "2026-12-09")).toEqual({ weekStart: "2026-12-07" });
    expect(parseScheduleQuery({ week: "2026-13-01" }, "2026-12-09")).toEqual({
      weekStart: "2026-12-07",
    });
    expect(parseScheduleQuery({ week: "x" }, "2026-12-09")).toEqual({ weekStart: "2026-12-07" });
  });

  it("links keep only the week", () => {
    expect(scheduleHref("2026-12-14")).toBe("/schedule?week=2026-12-14");
  });
});
