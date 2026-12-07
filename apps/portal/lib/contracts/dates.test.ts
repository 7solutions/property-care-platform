import { describe, expect, it } from "vitest";
import { dayBefore } from "./dates";
import { firstOfNextMonth, newContractValues } from "./defaults";

describe("dayBefore: the last day of a contract that a new one replaces", () => {
  it("steps back one calendar day across months, years and leap days", () => {
    expect(dayBefore("2027-04-01")).toBe("2027-03-31");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
    expect(dayBefore("2028-03-01")).toBe("2028-02-29");
    expect(dayBefore("2027-03-28")).toBe("2027-03-27");
  });
});

describe("newContractValues: defaults of a new draft (decided 2026-12-07)", () => {
  it("50 € without approval, 150 € emergency, 48 h, 30 days, starting next month", () => {
    expect(newContractValues("p", "2026-12-07")).toMatchObject({
      propertyId: "p",
      startDate: "2027-01-01",
      limitWithoutApproval: "50,00",
      emergencyLimit: "150,00",
      responseDeadlineHours: "48",
      noticePeriodDays: "30",
    });
    expect(firstOfNextMonth("2027-03-31")).toBe("2027-04-01");
  });
});
