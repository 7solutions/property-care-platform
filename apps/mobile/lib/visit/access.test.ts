import { describe, expect, it } from "vitest";
import { accessHideReason, accessVisibleMs, accessTimeLeftMs } from "./access";

// Access details (key, codes, neighbour) are kept in memory only, and only while needed
// (decided 2026-12-15): 10 minutes, until the app leaves the front, the order is no longer open
// or the technician signs out (the screens unmount then).

const shownAt = Date.parse("2030-01-10T08:00:00Z");
const open = { shownAt, now: shownAt + 60_000, appState: "active" as const, status: "scheduled" };

describe("when access details are hidden again", () => {
  it("shown: open order, app in front, within 10 minutes", () => {
    expect(accessHideReason(open)).toBeNull();
    expect(accessHideReason({ ...open, status: "in_progress" })).toBeNull();
    expect(accessHideReason({ ...open, now: shownAt + accessVisibleMs - 1 })).toBeNull();
  });

  it("after 10 minutes", () => {
    expect(accessVisibleMs).toBe(10 * 60_000);
    expect(accessHideReason({ ...open, now: shownAt + accessVisibleMs })).toBe("expired");
  });

  it("as soon as the app leaves the front (also the app switcher on iOS)", () => {
    expect(accessHideReason({ ...open, appState: "background" })).toBe("background");
    expect(accessHideReason({ ...open, appState: "inactive" })).toBe("background");
  });

  it("when the order is no longer open (completed, cancelled, taken away)", () => {
    for (const status of ["completed", "reviewed", "invoiced", "cancelled", "draft"]) {
      expect(accessHideReason({ ...open, status })).toBe("closed");
    }
  });

  it("the time left for the timer, never negative", () => {
    expect(accessTimeLeftMs(shownAt, shownAt)).toBe(accessVisibleMs);
    expect(accessTimeLeftMs(shownAt, shownAt + 4 * 60_000)).toBe(6 * 60_000);
    expect(accessTimeLeftMs(shownAt, shownAt + 11 * 60_000)).toBe(0);
  });
});
