import { describe, expect, it } from "vitest";
import { getMessages } from "@/lib/i18n";
import { dayLabel, monthLabel, weekRangeLabel } from "./labels";

const bs = getMessages("bs");
const de = getMessages("de");
const en = getMessages("en");

describe("schedule labels (dd.mm.yyyy in every language)", () => {
  it("a week within one month", () => {
    expect(weekRangeLabel("2026-12-07")).toBe("07.12.2026 – 13.12.2026");
  });

  it("a week across two months or years", () => {
    expect(weekRangeLabel("2026-12-28")).toBe("28.12.2026 – 03.01.2027");
  });

  it("day labels: weekday and dd.mm.", () => {
    expect(dayLabel("2026-12-07", bs)).toBe("Pon 07.12.");
    expect(dayLabel("2026-12-13", bs)).toBe("Ned 13.12.");
    expect(dayLabel("2026-12-13", de)).toBe("So 13.12.");
    expect(dayLabel("2026-12-13", en)).toBe("Sun 13.12.");
  });

  it("month names for the generate button", () => {
    expect(monthLabel("2027-01-01", bs)).toBe("januar");
  });
});
