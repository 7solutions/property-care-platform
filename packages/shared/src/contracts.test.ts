import { describe, expect, it } from "vitest";
import {
  areaInputSchema,
  catalogItemInputSchema,
  centsField,
  centsToInput,
  changePackageInputSchema,
  contractInputSchema,
  contractTermsInputSchema,
  defaultContractTerms,
  effectiveContractStatus,
  endContractInputSchema,
  formatMoney,
  packageInputSchema,
  servicePricesFromForm,
  todayIn,
} from "./contracts";
import { fieldErrors } from "./fields";

const uuid = "00000000-0000-4000-8000-000000000001";
const uuid2 = "00000000-0000-4000-8000-000000000002";
const nbsp = (text: string) => text.replace(/\u00a0/g, " ");

describe("centsField: money typed in the Bosnian format, as integer cents (rule 5)", () => {
  const field = centsField(0, 10_000_000);
  const parse = (value: unknown) => field.safeParse(value);

  it("reads whole amounts, decimals and thousands separators exactly", () => {
    expect(parse("39").data).toBe(3900);
    expect(parse(" 79 ").data).toBe(7900);
    expect(parse("39,5").data).toBe(3950);
    expect(parse("39,50").data).toBe(3950);
    expect(parse("0,07").data).toBe(7);
    expect(parse("1.250").data).toBe(125000);
    expect(parse("1.250,99").data).toBe(125099);
    expect(parse("12.345.678,10").success).toBe(false);
    expect(parse("0").data).toBe(0);
  });

  it("never rounds through floating point", () => {
    // 0.29 * 100 is 28.999999999999996 in floating point.
    expect(parse("0,29").data).toBe(29);
    expect(parse("1.234,56").data).toBe(123456);
    expect(parse("4,35").data).toBe(435);
  });

  it("refuses more than two decimals, misplaced dots and other text", () => {
    for (const value of ["1,005", "79.5", "1.25", "12,", ",5", "abc", "1 000", "€ 5", "5e2"]) {
      const result = parse(value);
      expect(result.success, value).toBe(false);
      expect(result.error!.issues[0]!.message, value).toBe("invalidNumber");
    }
  });

  it("checks the range in cents", () => {
    expect(parse("-1").success).toBe(false);
    expect(centsField(100, 500).safeParse("0,99").error?.issues[0]?.message).toBe("outOfRange");
    expect(centsField(100, 500).safeParse("5,01").error?.issues[0]?.message).toBe("outOfRange");
    expect(centsField(100, 500).safeParse("5").data).toBe(500);
  });
});

describe("formatMoney and centsToInput", () => {
  it("formats cents in the Bosnian style with the currency", () => {
    expect(nbsp(formatMoney(125000, "EUR"))).toBe("1.250,00 €");
    expect(nbsp(formatMoney(29337, "BAM"))).toBe("293,37 KM");
    expect(nbsp(formatMoney(7, "EUR"))).toBe("0,07 €");
    expect(nbsp(formatMoney(-1550, "EUR"))).toBe("-15,50 €");
  });

  it("writes cents back into the form's format", () => {
    expect(centsToInput(3950)).toBe("39,50");
    expect(centsToInput(3900)).toBe("39,00");
    expect(centsToInput(125099)).toBe("1.250,99");
    expect(centsToInput(7)).toBe("0,07");
  });
});

describe("defaultContractTerms (decided 2026-12-07)", () => {
  it("in euros: 50 € without approval, 150 € emergency, 48 h response, 30 days notice", () => {
    expect(defaultContractTerms("EUR")).toEqual({
      limitWithoutApprovalCents: 5000,
      emergencyLimitCents: 15000,
      responseDeadlineHours: 48,
      noticePeriodDays: 30,
    });
  });

  it("in marks: the same amounts at the fixed rate", () => {
    expect(defaultContractTerms("BAM")).toEqual({
      limitWithoutApprovalCents: 9779,
      emergencyLimitCents: 29337,
      responseDeadlineHours: 48,
      noticePeriodDays: 30,
    });
  });
});

describe("effectiveContractStatus: the end date is the last day of the contract", () => {
  const today = "2026-12-07";
  it("an active contract stays active up to and including its end date", () => {
    expect(effectiveContractStatus({ status: "active", endDate: null }, today)).toBe("active");
    expect(effectiveContractStatus({ status: "active", endDate: "2026-12-31" }, today)).toBe(
      "active",
    );
    expect(effectiveContractStatus({ status: "active", endDate: today }, today)).toBe("active");
  });

  it("counts as ended from the day after its end date, or when marked ended", () => {
    expect(effectiveContractStatus({ status: "active", endDate: "2026-12-06" }, today)).toBe(
      "ended",
    );
    expect(effectiveContractStatus({ status: "ended", endDate: "2027-01-31" }, today)).toBe(
      "ended",
    );
  });

  it("a draft is a draft", () => {
    expect(effectiveContractStatus({ status: "draft", endDate: null }, today)).toBe("draft");
  });
});

describe("todayIn", () => {
  it("is the calendar date in the property's time zone", () => {
    expect(todayIn("Europe/Sarajevo", new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(todayIn("Europe/Sarajevo", new Date("2026-06-30T21:59:00Z"))).toBe("2026-06-30");
    expect(todayIn("Europe/Sarajevo", new Date("2026-06-30T22:00:00Z"))).toBe("2026-07-01");
  });
});

describe("packageInputSchema (AP-31)", () => {
  const valid = {
    name: "Comfort",
    visitsPerMonth: "2",
    includedServices: "Provjetravanje\n\n  Pregled nakon nevremena  \nProvjetravanje",
    price: "79",
    currency: "EUR",
    active: "on",
  };

  it("parses a package with included services one per line", () => {
    expect(packageInputSchema.parse(valid)).toEqual({
      name: "Comfort",
      description: null,
      visitsPerMonth: 2,
      includedServices: ["Provjetravanje", "Pregled nakon nevremena"],
      priceCents: 7900,
      currency: "EUR",
      active: true,
    });
  });

  it("checks visits, price and currency", () => {
    const errors = (input: Record<string, unknown>) =>
      fieldErrors(packageInputSchema.safeParse({ ...valid, ...input }).error!);
    expect(errors({ visitsPerMonth: "0" })).toEqual({ visitsPerMonth: "outOfRange" });
    expect(errors({ visitsPerMonth: "32" })).toEqual({ visitsPerMonth: "outOfRange" });
    expect(errors({ price: "" })).toEqual({ price: "required" });
    expect(errors({ price: "79.5" })).toEqual({ price: "invalidNumber" });
    expect(errors({ currency: "USD" })).toEqual({ currency: "invalid" });
    expect(errors({ name: " " })).toEqual({ name: "required" });
    expect(errors({ includedServices: "x".repeat(121) })).toEqual({ includedServices: "tooLong" });
  });

  it("an unticked active box means inactive", () => {
    const { active: _, ...rest } = valid;
    expect(packageInputSchema.parse(rest).active).toBe(false);
  });
});

describe("contractInputSchema (AP-30)", () => {
  const valid = {
    propertyId: uuid,
    packageId: uuid2,
    startDate: "2027-01-01",
    noticePeriodDays: "30",
    limitWithoutApproval: "50",
    emergencyLimit: "150",
    responseDeadlineHours: "48",
    scopeOfAuthority: "Pustiti majstore u kuću; preuzimati poštu.",
  };

  it("parses a draft; the price is optional (the package price is used)", () => {
    expect(contractInputSchema.parse(valid)).toEqual({
      propertyId: uuid,
      packageId: uuid2,
      priceCents: null,
      startDate: "2027-01-01",
      noticePeriodDays: 30,
      limitWithoutApprovalCents: 5000,
      emergencyLimitCents: 15000,
      responseDeadlineHours: 48,
      scopeOfAuthority: "Pustiti majstore u kuću; preuzimati poštu.",
      notes: null,
    });
    expect(contractInputSchema.parse({ ...valid, price: "69,90" }).priceCents).toBe(6990);
  });

  it("checks dates, limits and the response deadline", () => {
    const errors = (input: Record<string, unknown>) =>
      fieldErrors(contractInputSchema.safeParse({ ...valid, ...input }).error!);
    expect(errors({ startDate: "" })).toEqual({ startDate: "required" });
    expect(errors({ startDate: "2027-02-30" })).toEqual({ startDate: "invalidDate" });
    expect(errors({ startDate: "02/01/2027" })).toEqual({ startDate: "invalidDate" });
    expect(contractInputSchema.parse({ ...valid, startDate: "1.2.2027" }).startDate).toBe(
      "2027-02-01",
    );
    expect(endContractInputSchema.parse({ endDate: "31.03.2027." })).toEqual({
      endDate: "2027-03-31",
    });
    expect(errors({ limitWithoutApproval: "-5" })).toEqual({
      limitWithoutApproval: "invalidNumber",
    });
    expect(errors({ emergencyLimit: "" })).toEqual({ emergencyLimit: "required" });
    expect(errors({ responseDeadlineHours: "0" })).toEqual({ responseDeadlineHours: "outOfRange" });
    expect(errors({ noticePeriodDays: "400" })).toEqual({ noticePeriodDays: "outOfRange" });
    expect(errors({ propertyId: "x" })).toEqual({ propertyId: "invalid" });
  });

  it("terms of an active contract: limits, deadline, authority, notice, notes", () => {
    const { propertyId: _p, packageId: _k, startDate: _s, ...terms } = valid;
    expect(contractTermsInputSchema.parse(terms)).toEqual({
      noticePeriodDays: 30,
      limitWithoutApprovalCents: 5000,
      emergencyLimitCents: 15000,
      responseDeadlineHours: 48,
      scopeOfAuthority: "Pustiti majstore u kuću; preuzimati poštu.",
      notes: null,
    });
  });

  it("ending and changing the package need a date (and a package)", () => {
    expect(endContractInputSchema.parse({ endDate: "2027-03-31" })).toEqual({
      endDate: "2027-03-31",
    });
    expect(fieldErrors(endContractInputSchema.safeParse({ endDate: "" }).error!)).toEqual({
      endDate: "required",
    });
    expect(changePackageInputSchema.parse({ packageId: uuid, startDate: "2027-04-01" })).toEqual({
      packageId: uuid,
      startDate: "2027-04-01",
    });
  });
});

describe("price list (AP-32)", () => {
  it("parses an extra service", () => {
    expect(
      catalogItemInputSchema.parse({ name: "Košenje trave", unit: "visit", active: "on" }),
    ).toEqual({
      name: "Košenje trave",
      description: null,
      unit: "visit",
      requiresApproval: false,
      active: true,
    });
    expect(
      fieldErrors(catalogItemInputSchema.safeParse({ name: "x", unit: "litre" }).error!),
    ).toEqual({ unit: "invalid" });
  });

  it("reads one price per area; an empty field means not offered there", () => {
    expect(
      servicePricesFromForm({ [`price_${uuid}`]: "40", [`price_${uuid2}`]: " " }, [uuid, uuid2]),
    ).toEqual({ ok: true, prices: { [uuid]: 4000, [uuid2]: null } });
    expect(servicePricesFromForm({ [`price_${uuid}`]: "40,123" }, [uuid, uuid2])).toEqual({
      ok: false,
      fields: { [`price_${uuid}`]: "invalidNumber" },
    });
  });

  it("an area needs a name", () => {
    expect(areaInputSchema.parse({ name: " Laktaši " })).toEqual({ name: "Laktaši" });
    expect(fieldErrors(areaInputSchema.safeParse({ name: "" }).error!)).toEqual({
      name: "required",
    });
  });
});
