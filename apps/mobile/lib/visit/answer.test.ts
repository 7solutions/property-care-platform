import { describe, expect, it } from "vitest";
import { asksForUrgentCall, isOrderOpen, nextAnswer } from "./answer";
import type { AnswerDraft } from "./store";

// Field test of PR #21 (2026-12-16): an issue marked by the technician arrived as "high" and no
// alert was raised. The stored commands showed the phone sent "high" (the middle choice), never
// "urgent". These pin down that choosing "Hitno" saves "urgent" and asks for the call.

const card = (saved: AnswerDraft | null = null) => ({
  itemId: "item-1",
  roomId: "room-1",
  result: "issue" as const,
  note: "Pukla cijev",
  saved,
});
const issue: AnswerDraft = {
  itemId: "item-1",
  roomId: "room-1",
  result: "issue",
  note: "Pukla cijev",
  urgency: "normal",
  resolvedOnSite: false,
};

describe("the answer a card saves", () => {
  it("choosing Hitno saves urgency urgent, keeping note and resolved on site", () => {
    expect(nextAnswer(card({ ...issue, resolvedOnSite: true }), { urgency: "urgent" })).toEqual({
      ...issue,
      urgency: "urgent",
      resolvedOnSite: true,
    });
  });

  it("a later change (resolved on site) keeps the stored urgency", () => {
    expect(
      nextAnswer(card({ ...issue, urgency: "urgent" }), { resolvedOnSite: true })?.urgency,
    ).toBe("urgent");
  });

  it("an issue starts as normal; without a note nothing is saved", () => {
    expect(nextAnswer(card(), {})?.urgency).toBe("normal");
    expect(nextAnswer({ ...card(), note: "  " }, {})).toBeNull();
  });

  it("ok or not possible drop urgency and resolved on site", () => {
    expect(
      nextAnswer({ ...card({ ...issue, urgency: "urgent" }), result: "ok" }, { result: "ok" }),
    ).toMatchObject({ urgency: null, resolvedOnSite: false, result: "ok" });
  });
});

describe("the urgent call prompt", () => {
  it("appears when the finding becomes Hitno, not for Visoko, not again while urgent", () => {
    expect(asksForUrgentCall(issue, "urgent")).toBe(true);
    expect(asksForUrgentCall({ ...issue, urgency: "high" }, "urgent")).toBe(true);
    expect(asksForUrgentCall(issue, "high")).toBe(false);
    expect(asksForUrgentCall({ ...issue, urgency: "urgent" }, "urgent")).toBe(false);
  });
});

describe("open orders", () => {
  it("scheduled and in progress only", () => {
    expect(["scheduled", "in_progress"].every(isOrderOpen)).toBe(true);
    expect(["completed", "reviewed", "invoiced", "cancelled", "draft"].some(isOrderOpen)).toBe(
      false,
    );
  });
});
