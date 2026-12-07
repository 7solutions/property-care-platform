import { describe, expect, it } from "vitest";
import { getMessages } from "@/lib/i18n";
import { dayLabel, monthLabel, weekRangeLabel } from "./labels";

const bs = getMessages("bs");
const en = getMessages("en");

describe("schedule labels (mockup: Sedmica 7.–13. decembar 2026)", () => {
  it("a week within one month", () => {
    expect(weekRangeLabel("2026-12-07", bs)).toBe("7.–13. decembar 2026");
    expect(weekRangeLabel("2026-12-07", en)).toBe("7–13 December 2026");
  });

  it("a week across two months or years", () => {
    expect(weekRangeLabel("2026-12-28", bs)).toBe("28. decembar – 3. januar 2027");
  });

  it("day labels: Pon 7.", () => {
    expect(dayLabel("2026-12-07", bs)).toBe("Pon 7.");
    expect(dayLabel("2026-12-13", bs)).toBe("Ned 13.");
    expect(dayLabel("2026-12-13", en)).toBe("Sun 13");
  });

  it("month names for the generate button", () => {
    expect(monthLabel("2027-01-01", bs)).toBe("januar");
  });
});
