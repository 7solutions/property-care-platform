import { describe, expect, it } from "vitest";
import { jobHealth, monthlyVisitsDue, type JobRunSummary } from "./jobs";

const run = (status: JobRunSummary["status"], startedAt: string): JobRunSummary => ({
  status,
  startedAt,
  finishedAt: status === "running" ? null : startedAt,
});

describe("monthlyVisitsDue: the last local 20th, from four hours after its midnight", () => {
  it("before 04:00 on the 20th the previous month's 20th is due", () => {
    // 20 January 2030, 03:59 in Sarajevo (UTC+1).
    expect(monthlyVisitsDue(new Date("2030-01-20T02:59:00Z")).toISOString()).toBe(
      "2029-12-19T23:00:00.000Z",
    );
    expect(monthlyVisitsDue(new Date("2030-01-20T03:00:00Z")).toISOString()).toBe(
      "2030-01-19T23:00:00.000Z",
    );
  });

  it("in summer time and across the year", () => {
    // 25 July 2030 in Sarajevo (UTC+2).
    expect(monthlyVisitsDue(new Date("2030-07-25T10:00:00Z")).toISOString()).toBe(
      "2030-07-19T22:00:00.000Z",
    );
    expect(monthlyVisitsDue(new Date("2030-01-05T10:00:00Z")).toISOString()).toBe(
      "2029-12-19T23:00:00.000Z",
    );
  });
});

describe("jobHealth", () => {
  const now = new Date("2030-01-25T12:00:00Z");

  it("never without runs", () => {
    expect(jobHealth("contract_end", [], now)).toBe("never");
  });

  it("daily jobs: ok within 26 hours of the last success, late after", () => {
    expect(jobHealth("contract_end", [run("succeeded", "2030-01-24T10:00:01Z")], now)).toBe("ok");
    expect(jobHealth("contract_end", [run("succeeded", "2030-01-24T09:59:00Z")], now)).toBe("late");
  });

  it("quote reminders: late an hour after the last success", () => {
    expect(jobHealth("quote_reminders", [run("succeeded", "2030-01-25T11:15:00Z")], now)).toBe(
      "ok",
    );
    expect(jobHealth("quote_reminders", [run("succeeded", "2030-01-25T10:59:00Z")], now)).toBe(
      "late",
    );
  });

  it("failed when the latest finished run failed; skipped and running runs do not count", () => {
    const runs = [
      run("succeeded", "2030-01-25T08:00:00Z"),
      run("failed", "2030-01-25T09:00:00Z"),
      run("skipped", "2030-01-25T10:00:00Z"),
      run("running", "2030-01-25T11:00:00Z"),
    ];
    expect(jobHealth("contract_end", runs, now)).toBe("failed");
    expect(
      jobHealth("contract_end", [...runs, run("succeeded", "2030-01-25T10:30:00Z")], now),
    ).toBe("ok");
  });

  it("late when only skipped or running runs exist", () => {
    expect(jobHealth("contract_end", [run("skipped", "2030-01-25T10:00:00Z")], now)).toBe("late");
  });

  it("monthly visits: ok once they ran on or after this month's 20th", () => {
    expect(jobHealth("monthly_visits", [run("succeeded", "2030-01-20T01:00:00Z")], now)).toBe("ok");
    expect(jobHealth("monthly_visits", [run("succeeded", "2030-01-19T01:00:00Z")], now)).toBe(
      "late",
    );
    // On 10 February the January run is enough.
    expect(
      jobHealth(
        "monthly_visits",
        [run("succeeded", "2030-01-20T01:00:00Z")],
        new Date("2030-02-10T12:00:00Z"),
      ),
    ).toBe("ok");
  });
});
