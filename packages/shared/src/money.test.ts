import { describe, expect, it } from "vitest";
import { addMoney, convertMoney, EUR_TO_BAM_RATE, money, moneySchema } from "./money";

describe("money", () => {
  it("accepts only integer cents", () => {
    expect(money(1050, "EUR")).toEqual({ amountCents: 1050, currency: "EUR" });
    expect(() => money(10.5, "EUR")).toThrow();
    expect(() => money(Number.NaN, "BAM")).toThrow();
    expect(() => money(Number.MAX_SAFE_INTEGER + 1, "EUR")).toThrow();
  });

  it("documents the fixed rate", () => {
    expect(EUR_TO_BAM_RATE).toBe("1.95583");
  });

  it("converts EUR to BAM at 1.95583", () => {
    expect(convertMoney(money(100, "EUR"), "BAM")).toEqual(money(196, "BAM")); // 1.95583
    expect(convertMoney(money(5000, "EUR"), "BAM")).toEqual(money(9779, "BAM")); // 97.7915
    expect(convertMoney(money(1_000_000, "EUR"), "BAM")).toEqual(money(1_955_830, "BAM"));
  });

  it("converts BAM to EUR at 1.95583", () => {
    expect(convertMoney(money(195_583, "BAM"), "EUR")).toEqual(money(100_000, "EUR"));
    expect(convertMoney(money(9779, "BAM"), "EUR")).toEqual(money(5000, "EUR")); // 4999.92 cents
    expect(convertMoney(money(100, "BAM"), "EUR")).toEqual(money(51, "EUR")); // 0.51129
  });

  it("rounds half away from zero, symmetrically for negative amounts", () => {
    // 50000 EUR cents = exactly 97791.5 BAM cents.
    expect(convertMoney(money(50_000, "EUR"), "BAM").amountCents).toBe(97_792);
    expect(convertMoney(money(-50_000, "EUR"), "BAM").amountCents).toBe(-97_792);
    expect(convertMoney(money(-5000, "EUR"), "BAM").amountCents).toBe(-9779);
    expect(convertMoney(money(-50, "BAM"), "EUR").amountCents).toBe(-26); // -25.56
  });

  it("returns the same value when the currency does not change", () => {
    expect(convertMoney(money(1234, "BAM"), "BAM")).toEqual(money(1234, "BAM"));
  });

  it("adds amounts only in the same currency", () => {
    expect(addMoney(money(1050, "EUR"), money(250, "EUR"))).toEqual(money(1300, "EUR"));
    expect(() => addMoney(money(1050, "EUR"), money(250, "BAM"))).toThrow(/currency/i);
  });

  it("validates input with zod", () => {
    expect(moneySchema.safeParse({ amountCents: 100, currency: "EUR" }).success).toBe(true);
    expect(moneySchema.safeParse({ amountCents: 1.5, currency: "EUR" }).success).toBe(false);
    expect(moneySchema.safeParse({ amountCents: 100, currency: "USD" }).success).toBe(false);
  });
});
