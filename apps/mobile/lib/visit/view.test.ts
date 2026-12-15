import type { FieldOrderDetail } from "@pcp/shared";
import { describe, expect, it } from "vitest";
import type { Command, VisitDraft } from "./store";
import {
  answerOf,
  isLocked,
  checklistGroups,
  metersDone,
  missingLines,
  parseReading,
  photosOf,
  serverMissingLines,
  syncState,
} from "./view";

const order = {
  checklist: [
    { id: "doors", text: "Vrata zaključana", photoRequired: false, perRoom: false },
    { id: "damp", text: "Vlaga", photoRequired: true, perRoom: true },
  ],
  rooms: [
    { id: "r1", name: "Kuhinja" },
    { id: "r2", name: "Kupatilo" },
  ],
  meters: [
    { id: "m1", label: "Voda", meterType: "water", history: [] },
    { id: "m2", label: "", meterType: "electricity", history: [] },
  ],
} as unknown as FieldOrderDetail;

const draft = (over: Partial<VisitDraft> = {}): VisitDraft => ({
  orderId: "o1",
  startedAt: "2030-01-10T08:00:00Z",
  startLatitude: null,
  startLongitude: null,
  timeSpentMinutes: null,
  submittedAt: null,
  blocked: null,
  answers: [],
  readings: [],
  photos: [],
  ...over,
});

const answer = (
  itemId: string,
  roomId: string | null,
  result: "ok" | "issue" | "not_possible",
) => ({
  itemId,
  roomId,
  result,
  note: result === "issue" ? "x" : null,
  urgency: null,
  resolvedOnSite: false,
});

const photo = (id: string, itemId: string | null, roomId: string | null) => ({
  id,
  itemId,
  roomId,
  meterId: null,
  fileUri: `file:///${id}.jpg`,
  takenAt: "2030-01-10T08:10:00Z",
  latitude: null,
  longitude: null,
  createdAt: "2030-01-10T08:10:00Z",
});

describe("checklist by room", () => {
  it("puts the items answered once under General, then the per-room items for every room", () => {
    const groups = checklistGroups(order.checklist, order.rooms);
    expect(groups.map((g) => [g.roomName, g.items.map((i) => i.id)])).toEqual([
      [null, ["doors"]],
      ["Kuhinja", ["damp"]],
      ["Kupatilo", ["damp"]],
    ]);
  });

  it("has no room groups without per-room items, and no General without single items", () => {
    expect(checklistGroups([order.checklist[0]!], order.rooms)).toHaveLength(1);
    expect(checklistGroups([order.checklist[1]!], order.rooms).map((g) => g.roomId)).toEqual([
      "r1",
      "r2",
    ]);
  });

  it("finds the answer and the photos of exactly one item in one room", () => {
    const d = draft({
      answers: [answer("damp", "r1", "issue"), answer("doors", null, "ok")],
      photos: [photo("p1", "damp", "r1"), photo("p2", "damp", "r2"), photo("p3", null, null)],
    });
    expect(answerOf(d, "damp", "r1")?.result).toBe("issue");
    expect(answerOf(d, "damp", "r2")).toBeNull();
    expect(answerOf(d, "doors", null)?.result).toBe("ok");
    expect(photosOf(d, "damp", "r1").map((p) => p.id)).toEqual(["p1"]);
    expect(photosOf(null, "damp", "r1")).toEqual([]);
  });
});

describe("meter value as typed", () => {
  it("accepts the local formats the portal accepts", () => {
    expect(parseReading("1234,5")).toBe(1234.5);
    expect(parseReading("1.234,567")).toBe(1234.567);
    expect(parseReading(" 42 ")).toBe(42);
  });

  it("refuses what the server would refuse", () => {
    for (const text of ["", "-3", "abc", "1,2345", "123456789012"]) {
      expect(parseReading(text)).toBeNull();
    }
  });
});

describe("what keeps the report from being sent (FA-21)", () => {
  it("lists unanswered items per room and photos only for photo-required items", () => {
    const d = draft({
      answers: [answer("doors", null, "ok"), answer("damp", "r1", "issue")],
    });
    expect(missingLines(order, d)).toEqual([
      { kind: "answer", text: "Vlaga", roomName: "Kupatilo" },
      { kind: "photo", text: "Vlaga", roomName: "Kuhinja" },
    ]);
  });

  it("needs no photo where the item could not be checked, and none on other items", () => {
    const d = draft({
      answers: [
        answer("doors", null, "issue"),
        answer("damp", "r1", "not_possible"),
        answer("damp", "r2", "ok"),
      ],
      photos: [photo("p1", "damp", "r2"), photo("p2", null, null)],
    });
    expect(missingLines(order, d)).toEqual([]);
  });

  it("does not count a meter photo or a photo of another room", () => {
    const d = draft({
      answers: [
        answer("doors", null, "ok"),
        answer("damp", "r1", "ok"),
        answer("damp", "r2", "ok"),
      ],
      photos: [photo("p1", "damp", "r1"), { ...photo("p2", null, null), meterId: "m1" }],
    });
    expect(missingLines(order, d)).toEqual([
      { kind: "photo", text: "Vlaga", roomName: "Kupatilo" },
    ]);
  });

  it("every meter reading needs its photo (FA-26)", () => {
    const reading = (meterId: string, photoId: string | null) => ({
      id: `r-${meterId}`,
      meterId,
      value: 1,
      photoId,
      readAt: "2030-01-10T08:00:00Z",
      warning: null,
    });
    const d = draft({
      answers: [
        answer("doors", null, "ok"),
        answer("damp", "r1", "not_possible"),
        answer("damp", "r2", "not_possible"),
      ],
      readings: [reading("m1", "p1"), reading("m2", null)],
    });
    expect(missingLines(order, d)).toEqual([
      { kind: "meterPhoto", text: "", roomName: null, meterType: "electricity" },
    ]);
  });

  it("reads the server's list from a refused submit", () => {
    const error = {
      kind: "badRequest" as const,
      reason: null,
      status: 422,
      code: "incomplete",
      message: "The report is incomplete",
      details: {
        missingAnswers: [{ itemId: "doors", roomId: null }],
        missingPhotos: [{ answerId: "a1", itemId: "damp", roomId: "r2" }],
        missingMeterPhotos: [{ readingId: "x1", meterId: "m1" }],
      },
    };
    expect(serverMissingLines(order, error)).toEqual([
      { kind: "answer", text: "Vrata zaključana", roomName: null },
      { kind: "photo", text: "Vlaga", roomName: "Kupatilo" },
      { kind: "meterPhoto", text: "Voda", roomName: null, meterType: "water" },
    ]);
    // An older server without the meter list still reads.
    const { missingMeterPhotos: _ignored, ...older } = error.details;
    expect(serverMissingLines(order, { ...error, details: older })).toHaveLength(2);
    expect(serverMissingLines(order, { ...error, status: 409, code: "conflict" })).toBeNull();
    expect(serverMissingLines(order, { ...error, details: "garbage" })).toBeNull();
    expect(serverMissingLines(order, null)).toBeNull();
  });
});

describe("sending state", () => {
  const command = (id: string, state: Command["state"]) =>
    ({
      id,
      orderId: "o1",
      seq: 1,
      type: "answer",
      payload: {},
      state,
      attempts: 0,
      error: null,
    }) as unknown as Command;

  it("counts waiting commands, lists failed ones and shows a refused order", () => {
    const state = syncState(draft({ blocked: "unassigned" }), [
      command("a", "pending"),
      command("b", "failed"),
      command("c", "done"),
      command("d", "superseded"),
      command("e", "pending"),
    ]);
    expect(state.pending).toBe(2);
    expect(state.failed.map((c) => c.id)).toEqual(["b"]);
    expect(state.blocked).toBe("unassigned");
    expect(state.submitted).toBe(false);
    expect(syncState(null, []).blocked).toBeNull();
  });

  it("counts the order's meters read on this phone", () => {
    const reading = (meterId: string) => ({
      id: meterId,
      meterId,
      value: 1,
      photoId: null,
      readAt: "2030-01-10T08:00:00Z",
      warning: null,
    });
    expect(metersDone(order, draft({ readings: [reading("m1"), reading("gone")] }))).toBe(1);
  });
});

describe("locking the visit", () => {
  const submit = (state: Command["state"]) =>
    ({
      id: "s",
      orderId: "o1",
      seq: 9,
      type: "submit",
      payload: { timeSpentMinutes: 30 },
      state,
      attempts: 0,
      error: null,
    }) as Command;

  it("locks once the report is queued or sent, or the order is not ours", () => {
    expect(isLocked(draft(), [])).toBe(false);
    expect(isLocked(draft(), [submit("pending")])).toBe(true);
    expect(isLocked(draft(), [submit("done")])).toBe(true);
    expect(isLocked(draft({ submittedAt: "2030-01-10T10:00:00Z" }), [])).toBe(true);
    expect(isLocked(draft({ blocked: "unassigned" }), [])).toBe(true);
  });

  it("opens again when the submit was refused, so the missing items can be added", () => {
    expect(isLocked(draft(), [submit("failed")])).toBe(false);
    expect(isLocked(draft(), [submit("superseded")])).toBe(false);
  });
});
