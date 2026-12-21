import { describe, expect, it } from "vitest";
import { isPushMessage, noticeTarget } from "./notice";

const orderId = "11111111-1111-4111-8111-111111111111";

describe("a tapped notification", () => {
  it("assigned and rescheduled open the order; unassigned and cancelled the list", () => {
    expect(noticeTarget({ orderId, kind: "assigned" })).toEqual({ screen: "order", orderId });
    expect(noticeTarget({ orderId, kind: "rescheduled" })).toEqual({ screen: "order", orderId });
    expect(noticeTarget({ orderId, kind: "unassigned" })).toEqual({ screen: "list" });
    expect(noticeTarget({ orderId, kind: "cancelled" })).toEqual({ screen: "list" });
  });

  it("the app's own notices (order id only) open the order; anything else nothing", () => {
    expect(noticeTarget({ orderId })).toEqual({ screen: "order", orderId });
    expect(noticeTarget({})).toBeNull();
    expect(noticeTarget(null)).toBeNull();
    expect(noticeTarget({ orderId: 5 })).toBeNull();
  });

  it("only the server's messages count as push", () => {
    expect(isPushMessage({ orderId, kind: "assigned" })).toBe(true);
    expect(isPushMessage({ orderId })).toBe(false);
    expect(isPushMessage({ orderId, kind: "other" })).toBe(false);
  });
});
