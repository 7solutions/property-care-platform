import { describe, expect, it } from "vitest";
import { fieldErrors } from "./fields";
import { divideRounded } from "./money";
import {
  approvalDecisionInputSchema,
  lineTotalCents,
  maySelectAsApprover,
  needsReapproval,
  quantityField,
  quoteInputSchema,
  quoteLineInputSchema,
  quoteReminderState,
  quoteRoute,
  quoteTotalCents,
  withinEmergencyLimit,
} from "./quotes";

// Quotes and approvals (docs/fsd.md §4.2, decisions of 2026-12-09). Money first: rounding,
// routing exactly at the limit, the +10 % boundary and the emergency limit.

describe("rounding (one helper, half up)", () => {
  it("rounds exactly .5 up and anything below down", () => {
    expect(divideRounded(5n, 10n)).toBe(1n); // 0.5
    expect(divideRounded(4n, 10n)).toBe(0n); // 0.4
    expect(divideRounded(15n, 10n)).toBe(2n); // 1.5
    expect(divideRounded(25n, 10n)).toBe(3n); // 2.5: not banker's rounding
    expect(divideRounded(2499n, 1000n)).toBe(2n);
    expect(divideRounded(2500n, 1000n)).toBe(3n);
  });

  it("refuses a zero or negative denominator", () => {
    expect(() => divideRounded(1n, 0n)).toThrow(RangeError);
    expect(() => divideRounded(1n, -1n)).toThrow(RangeError);
  });
});

describe("line total = quantity (thousandths) × unit price (cents) / 1000", () => {
  it("multiplies whole quantities exactly", () => {
    expect(lineTotalCents(1000, 4000)).toBe(4000); // 1 × 40,00
    expect(lineTotalCents(3000, 2550)).toBe(7650); // 3 × 25,50
    expect(lineTotalCents(0, 4000)).toBe(0);
  });

  it("rounds a result of exactly .5 cent up", () => {
    expect(lineTotalCents(1500, 1)).toBe(2); // 1,5 × 0,01 = 1,5 cents
    expect(lineTotalCents(500, 1)).toBe(1); // 0,5 cents
    expect(lineTotalCents(2500, 3)).toBe(8); // 7,5 cents
    expect(lineTotalCents(1250, 1002)).toBe(1253); // 1252,5 cents
  });

  it("rounds just below and just above .5 to the nearest cent", () => {
    expect(lineTotalCents(1499, 1)).toBe(1); // 1,499 cents
    expect(lineTotalCents(1501, 1)).toBe(2); // 1,501 cents
    expect(lineTotalCents(333, 1000)).toBe(333); // 0,333 × 10,00
    expect(lineTotalCents(1333, 2999)).toBe(3998); // 3997,667 cents
  });

  it("stays exact for large amounts (no floating point)", () => {
    // 9.999.999,999 hours at 99.999,99 would overflow a float's exact range.
    expect(lineTotalCents(9_999_999, 9_999_999)).toBe(99_999_980_000);
    expect(lineTotalCents(1_000_001, 9_999_999)).toBe(10_000_009_000);
  });

  it("refuses non-integer or negative input", () => {
    expect(() => lineTotalCents(1.5, 100)).toThrow();
    expect(() => lineTotalCents(1000, 10.5)).toThrow();
    expect(() => lineTotalCents(-1000, 100)).toThrow();
    expect(() => lineTotalCents(1000, -100)).toThrow();
  });

  it("sums a quote's line totals (each line rounded on its own)", () => {
    expect(
      quoteTotalCents([
        { quantityMilli: 1500, unitPriceCents: 1 }, // 1,5 → 2
        { quantityMilli: 1500, unitPriceCents: 1 }, // 1,5 → 2
      ]),
    ).toBe(4);
    expect(quoteTotalCents([])).toBe(0);
  });
});

describe("routing when a quote is sent", () => {
  const base = { limitCents: 5000, requiresApproval: false, isReplacement: false };

  it("approves automatically up to and including the limit", () => {
    expect(quoteRoute({ ...base, totalCents: 4999 })).toBe("auto");
    expect(quoteRoute({ ...base, totalCents: 5000 })).toBe("auto");
    expect(quoteRoute({ ...base, totalCents: 0 })).toBe("auto");
  });

  it("asks the owner one cent above the limit", () => {
    expect(quoteRoute({ ...base, totalCents: 5001 })).toBe("owner");
  });

  it("asks the owner when an item requires approval, whatever the amount", () => {
    expect(quoteRoute({ ...base, totalCents: 100, requiresApproval: true })).toBe("owner");
  });

  it("never approves a replacement quote automatically", () => {
    expect(quoteRoute({ ...base, totalCents: 100, isReplacement: true })).toBe("owner");
  });

  it("without an active contract the limit is 0: only a zero quote passes", () => {
    expect(quoteRoute({ ...base, limitCents: 0, totalCents: 1 })).toBe("owner");
    expect(quoteRoute({ ...base, limitCents: 0, totalCents: 0 })).toBe("auto");
  });
});

describe("re-approval after the actual cost", () => {
  const owner = { approvedTotalCents: 10_000, approvedChannel: "app" as const, limitCents: 5000 };

  it("is not needed up to exactly +10 %", () => {
    expect(needsReapproval({ ...owner, actualCents: 10_000 })).toBe(false);
    expect(needsReapproval({ ...owner, actualCents: 11_000 })).toBe(false);
    expect(needsReapproval({ ...owner, actualCents: 8000 })).toBe(false);
  });

  it("is needed one cent above +10 %", () => {
    expect(needsReapproval({ ...owner, actualCents: 11_001 })).toBe(true);
  });

  it("compares without rounding: 10 % of an odd amount is not cut to whole cents", () => {
    // 10 % of 999 cents is 99,9: 1098 is within, 1099 is above.
    expect(needsReapproval({ ...owner, approvedTotalCents: 999, actualCents: 1098 })).toBe(false);
    expect(needsReapproval({ ...owner, approvedTotalCents: 999, actualCents: 1099 })).toBe(true);
  });

  it("an automatically approved quote ending above the limit needs approval, even under +10 %", () => {
    const auto = { approvedTotalCents: 4800, approvedChannel: "auto" as const, limitCents: 5000 };
    expect(needsReapproval({ ...auto, actualCents: 5000 })).toBe(false);
    expect(needsReapproval({ ...auto, actualCents: 5001 })).toBe(true); // +4,2 %
  });

  it("the limit rule applies to automatic approvals only", () => {
    expect(needsReapproval({ ...owner, approvedTotalCents: 4800, actualCents: 5001 })).toBe(false);
  });

  it("is not needed while no actual cost is recorded", () => {
    expect(needsReapproval({ ...owner, actualCents: null })).toBe(false);
  });
});

describe("emergency and phone limit", () => {
  it("allows up to and including the emergency limit", () => {
    expect(withinEmergencyLimit(15_000, 15_000)).toBe(true);
    expect(withinEmergencyLimit(14_999, 15_000)).toBe(true);
    expect(withinEmergencyLimit(15_001, 15_000)).toBe(false);
  });

  it("allows nothing above 0 without an active contract", () => {
    expect(withinEmergencyLimit(1, 0)).toBe(false);
    expect(withinEmergencyLimit(0, 0)).toBe(true);
  });
});

describe("who can be named as the owner's side of a decision", () => {
  it("the owner, or a member with the approval right", () => {
    expect(maySelectAsApprover({ role: "owner", canApprove: true })).toBe(true);
    expect(maySelectAsApprover({ role: "member", canApprove: true })).toBe(true);
    expect(maySelectAsApprover({ role: "member", canApprove: false })).toBe(false);
  });
});

describe("reminder states (no automatic expiry)", () => {
  const deadlineAt = "2030-01-10T12:00:00Z";
  const sent = { status: "sent" as const, deadlineAt };

  it("waits until 24 hours before the deadline", () => {
    expect(quoteReminderState(sent, new Date("2030-01-09T11:59:59Z"))).toBe("waiting");
  });

  it("is due for a reminder from 24 hours before", () => {
    expect(quoteReminderState(sent, new Date("2030-01-09T12:00:00Z"))).toBe("reminder_due");
    expect(quoteReminderState(sent, new Date("2030-01-10T11:59:59Z"))).toBe("reminder_due");
  });

  it("is overdue from the deadline and stays open", () => {
    expect(quoteReminderState(sent, new Date("2030-01-10T12:00:00Z"))).toBe("overdue");
    expect(quoteReminderState(sent, new Date("2031-01-01T00:00:00Z"))).toBe("overdue");
  });

  it("has no reminder state unless the quote is sent", () => {
    for (const status of ["draft", "approved", "rejected", "withdrawn"] as const) {
      expect(quoteReminderState({ status, deadlineAt }, new Date("2031-01-01T00:00:00Z"))).toBe(
        "none",
      );
    }
    expect(quoteReminderState({ status: "sent", deadlineAt: null }, new Date())).toBe("none");
  });

  it("the states the scheduled job recorded count even before the clock says so", () => {
    const early = new Date("2030-01-08T00:00:00Z");
    expect(quoteReminderState({ ...sent, ownerReminderAt: "2030-01-09T12:00:00Z" }, early)).toBe(
      "reminder_due",
    );
    expect(
      quoteReminderState(
        {
          ...sent,
          ownerReminderAt: "2030-01-09T12:00:00Z",
          dispatcherAlertAt: "2030-01-10T12:00:00Z",
        },
        early,
      ),
    ).toBe("overdue");
    expect(
      quoteReminderState(
        { status: "approved", deadlineAt, dispatcherAlertAt: "2030-01-10T12:00:00Z" },
        early,
      ),
    ).toBe("none");
  });
});

describe("quantity input", () => {
  const parse = (value: string) => quantityField.safeParse(value);

  it("reads up to three decimals as thousandths, in the Bosnian format", () => {
    expect(parse("1").data).toBe(1000);
    expect(parse("1,5").data).toBe(1500);
    expect(parse("0,125").data).toBe(125);
    expect(parse("1.250,5").data).toBe(1_250_500);
  });

  it("refuses zero, a fourth decimal and a dot used as decimal separator", () => {
    expect(parse("0").success).toBe(false);
    expect(parse("1,2345").success).toBe(false);
    expect(parse("1.5").success).toBe(false);
    expect(parse("").success).toBe(false);
  });
});

describe("form schemas", () => {
  it("a free line needs a description, a unit and a price", () => {
    const ok = quoteLineInputSchema.safeParse({
      kind: "labour",
      description: "Rad vodoinstalatera",
      unit: "hour",
      quantity: "2",
      unitPrice: "25,00",
      costPrice: "",
    });
    expect(ok.success).toBe(true);
    expect(ok.data).toMatchObject({
      quantityMilli: 2000,
      unitPriceCents: 2500,
      costPriceCents: null,
    });
    expect(
      quoteLineInputSchema.safeParse({
        kind: "labour",
        description: "",
        unit: "hour",
        quantity: "1",
      }).success,
    ).toBe(false);
  });

  it("a price-list line takes its price from the list", () => {
    const ok = quoteLineInputSchema.safeParse({
      kind: "other",
      catalogItemId: "00000000-0000-4000-8000-000000000121",
      quantity: "1",
    });
    expect(ok.success).toBe(true);
    expect(ok.data).toMatchObject({ unitPriceCents: null, description: null });
  });

  it("a rejection, a phone or written rejection and an emergency need a reason", () => {
    const member = "00000000-0000-4000-8000-000000000041";
    expect(
      approvalDecisionInputSchema.safeParse({
        channel: "phone",
        decision: "rejected",
        memberId: member,
        reason: "",
      }).success,
    ).toBe(false);
    expect(
      approvalDecisionInputSchema.safeParse({
        channel: "emergency",
        decision: "approved",
        reason: "",
      }).success,
    ).toBe(false);
    expect(
      approvalDecisionInputSchema.safeParse({
        channel: "emergency",
        decision: "approved",
        reason: "Pukla cijev, voda u kupatilu",
      }).success,
    ).toBe(true);
  });

  it("phone and written decisions name the owner's side; written ones the source and time", () => {
    const member = "00000000-0000-4000-8000-000000000041";
    expect(
      approvalDecisionInputSchema.safeParse({ channel: "phone", decision: "approved" }).success,
    ).toBe(false);
    expect(
      approvalDecisionInputSchema.safeParse({
        channel: "written",
        decision: "approved",
        memberId: member,
      }).success,
    ).toBe(false);
    const written = approvalDecisionInputSchema.safeParse({
      channel: "written",
      decision: "approved",
      memberId: member,
      writtenSource: "whatsapp",
      messageDate: "09.01.2030",
      messageTime: "10:15",
    });
    expect(written.success).toBe(true);
    expect(written.data!.messageAt).toBe("2030-01-09T09:15:00.000Z");
  });

  it("a quote's proposed date is typed as dd.mm.yyyy", () => {
    expect(quoteInputSchema.parse({ proposedDate: "20.1.2027" }).proposedDate).toBe("2027-01-20");
    expect(fieldErrors(quoteInputSchema.safeParse({ proposedDate: "01/20/2027" }).error!)).toEqual({
      proposedDate: "invalidDate",
    });
  });

  it("the time of a written message is a date and a 24-hour time in Sarajevo", () => {
    const base = {
      channel: "written",
      decision: "approved",
      memberId: "00000000-0000-4000-8000-000000000041",
      writtenSource: "email",
    };
    const parse = (input: Record<string, unknown>) =>
      approvalDecisionInputSchema.safeParse({ ...base, ...input });
    expect(parse({ messageDate: "1.7.2027", messageTime: "0:30" }).data!.messageAt).toBe(
      "2027-06-30T22:30:00.000Z",
    );
    const errors = (input: Record<string, unknown>) => fieldErrors(parse(input).error!);
    expect(errors({ messageDate: "", messageTime: "" })).toEqual({
      messageDate: "required",
      messageTime: "required",
    });
    expect(errors({ messageDate: "09.01.2030", messageTime: "2:15 PM" })).toEqual({
      messageTime: "invalidTime",
    });
    expect(errors({ messageDate: "01/09/2030", messageTime: "10:15" })).toEqual({
      messageDate: "invalidDate",
    });
    expect(errors({ messageDate: "28.03.2027", messageTime: "02:30" })).toEqual({
      messageTime: "invalidTime",
    });
  });

  it("an emergency is an approval only", () => {
    expect(
      approvalDecisionInputSchema.safeParse({
        channel: "emergency",
        decision: "rejected",
        reason: "x",
      }).success,
    ).toBe(false);
  });
});
