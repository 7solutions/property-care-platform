import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqlDb } from "./sql";
import { createVisitStore, type VisitStore } from "./store";
import { createTestLocalDb } from "./test-db";

const order = "order-1";
const otherOrder = "order-2";
let db: SqlDb & { close(): void };
let store: VisitStore;
let clock = 0;
const now = () => new Date(Date.UTC(2030, 0, 10, 8, 0, clock++));

beforeEach(async () => {
  db = await createTestLocalDb();
  store = createVisitStore(db, "tech-a", now);
});
afterEach(() => db.close());

const start = (id = order, commandId = `start-${id}`) =>
  store.start(id, commandId, {
    startedAt: "2030-01-10T08:00:00Z",
    latitude: 45.1,
    longitude: 17.2,
  });

const answer = {
  itemId: "item-1",
  roomId: "room-1",
  result: "issue" as const,
  note: "Vlaga u uglu",
  urgency: "high" as const,
  resolvedOnSite: false,
};

describe("the visit draft (FA-24)", () => {
  it("is started once, with a start command; starting again changes nothing", async () => {
    await start();
    await start(order, "start-again");
    expect(await store.getVisit(order)).toMatchObject({
      orderId: order,
      startedAt: "2030-01-10T08:00:00Z",
      startLatitude: 45.1,
      startLongitude: 17.2,
      blocked: null,
    });
    expect((await store.pendingCommands()).map((c) => [c.type, c.id])).toEqual([
      ["start", `start-${order}`],
    ]);
  });

  it("keeps the latest answer per item and room, with one command per change, in order", async () => {
    await start();
    await store.saveAnswer(order, "a1", { ...answer, result: "ok", note: null, urgency: null });
    await store.saveAnswer(order, "a2", answer);
    await store.saveAnswer(order, "a3", { ...answer, roomId: null, itemId: "item-2" });
    const visit = await store.getVisit(order);
    expect(visit!.answers).toEqual([answer, { ...answer, roomId: null, itemId: "item-2" }]);
    expect((await store.pendingCommands()).map((c) => c.id)).toEqual([
      `start-${order}`,
      "a1",
      "a2",
      "a3",
    ]);
  });

  it("a reading keeps its id when saved again for the same meter", async () => {
    await start();
    const reading = {
      id: "r1",
      meterId: "m1",
      value: 120.5,
      photoId: null,
      readAt: "2030-01-10T08:10:00Z",
      warning: null,
    };
    await store.saveReading(order, "c1", reading);
    await store.saveReading(order, "c2", {
      ...reading,
      id: "r-new",
      value: 121,
      warning: "unusual",
    });
    const visit = await store.getVisit(order);
    expect(visit!.readings).toEqual([{ ...reading, value: 121, warning: "unusual" }]);
    const commands = await store.pendingCommands();
    expect(commands.filter((c) => c.type === "reading").map((c) => c.payload)).toEqual([
      { id: "r1", meterId: "m1", value: 120.5, photoId: null, readAt: "2030-01-10T08:10:00Z" },
      { id: "r1", meterId: "m1", value: 121, photoId: null, readAt: "2030-01-10T08:10:00Z" },
    ]);
  });

  it("refuses changes to a visit that was not started on this phone", async () => {
    await expect(store.saveAnswer(order, "a1", answer)).rejects.toThrow(/not been started/);
    expect(await store.pendingCommands()).toEqual([]);
  });

  it("a change and its command are stored together or not at all", async () => {
    await start();
    await store.saveAnswer(order, "same-id", answer);
    // The same command id again: the command insert fails, so the answer change is rolled back.
    await expect(
      store.saveAnswer(order, "same-id", { ...answer, note: "Drugačije" }),
    ).rejects.toThrow();
    expect((await store.getVisit(order))!.answers[0]!.note).toBe("Vlaga u uglu");
  });
});

describe("drafts belong to one technician", () => {
  it("another user on the same phone sees and sends nothing of it", async () => {
    await start();
    await store.saveAnswer(order, "a1", answer);
    const other = createVisitStore(db, "tech-b", now);
    expect(await other.getVisit(order)).toBeNull();
    expect(await other.pendingCommands()).toEqual([]);
    expect(await other.unsent()).toEqual({ pending: 0, failed: 0 });
    await other.retry();
    await other.setBlocked(order, "unassigned");
    expect(await store.unsent()).toEqual({ pending: 2, failed: 0 });
    expect((await store.getVisit(order))!.blocked).toBeNull();
  });

  it("the same order can be a separate draft for each technician", async () => {
    await start();
    const other = createVisitStore(db, "tech-b", now);
    await other.start(order, "b-start", {
      startedAt: "2030-01-10T09:00:00Z",
      latitude: null,
      longitude: null,
    });
    expect((await other.getVisit(order))!.startedAt).toBe("2030-01-10T09:00:00Z");
    expect((await store.getVisit(order))!.startedAt).toBe("2030-01-10T08:00:00Z");
  });
});

describe("what is not sent yet", () => {
  it("counts pending and failed commands, per order or in all", async () => {
    await start();
    await start(otherOrder);
    await store.saveAnswer(order, "a1", answer);
    await store.markDone(`start-${order}`);
    await store.markFailed("a1", {
      kind: "badRequest",
      reason: null,
      status: 400,
      code: "invalid",
      message: "x",
      details: null,
    });
    expect(await store.unsent()).toEqual({ pending: 1, failed: 1 });
    expect(await store.unsent(order)).toEqual({ pending: 0, failed: 1 });
  });

  it("try again: unblocks and puts failed commands back in their place", async () => {
    await start();
    await store.saveAnswer(order, "a1", answer);
    await store.markFailed(`start-${order}`, {
      kind: "server",
      reason: null,
      status: 500,
      code: null,
      message: "x",
      details: null,
    });
    await store.setBlocked(order, "unassigned");
    await store.retry(order);
    expect((await store.getVisit(order))!.blocked).toBeNull();
    expect((await store.pendingCommands()).map((c) => c.id)).toEqual([`start-${order}`, "a1"]);
  });
});

describe("a failed command replaced by a newer one for the same thing", () => {
  const failure = {
    kind: "badRequest" as const,
    reason: null,
    status: 422,
    code: "incomplete",
    message: "x",
    details: null,
  };

  it("a new submit closes the failed one; a new answer for the same item and room closes its failed answer", async () => {
    await start();
    await store.saveAnswer(order, "a1", answer);
    await store.saveAnswer(order, "a-other", { ...answer, itemId: "item-2" });
    await store.submit(order, "submit-1", 30);
    await store.markFailed("a1", failure);
    await store.markFailed("a-other", failure);
    await store.markFailed("submit-1", failure);
    expect(await store.unsent()).toEqual({ pending: 1, failed: 3 });

    await store.saveAnswer(order, "a2", { ...answer, note: "Ispravljeno" });
    await store.submit(order, "submit-2", 35);
    const states = (await store.commandsOf(order)).map((c) => `${c.id}:${c.state}`);
    expect(states).toEqual([
      `start-${order}:pending`,
      "a1:superseded",
      "a-other:failed",
      "submit-1:superseded",
      "a2:pending",
      "submit-2:pending",
    ]);
    expect(await store.unsent()).toEqual({ pending: 3, failed: 1 });
  });

  it("pending commands are never skipped (their order matters)", async () => {
    await start();
    await store.saveAnswer(order, "a1", answer);
    await store.saveAnswer(order, "a2", answer);
    expect((await store.pendingCommands()).map((c) => c.id)).toEqual([
      `start-${order}`,
      "a1",
      "a2",
    ]);
  });

  it("closed commands do not keep the draft after a successful submit", async () => {
    await start();
    await store.submit(order, "submit-1", 30);
    await store.markFailed("submit-1", failure);
    await store.submit(order, "submit-2", 30);
    for (const c of await store.pendingCommands()) await store.markDone(c.id);
    await store.markSubmitted(order);
    expect(await store.finish(order)).toEqual([]);
    expect(await store.getVisit(order)).toBeNull();
  });
});

describe("after a successful submit", () => {
  it("the draft goes away only when the server accepted the submit and nothing else is open", async () => {
    await start();
    await store.addPhoto(order, "p-cmd", {
      id: "photo-1",
      itemId: "item-1",
      roomId: null,
      meterId: null,
      fileUri: "file:///photos/photo-1.jpg",
      takenAt: "2030-01-10T08:05:00Z",
      latitude: null,
      longitude: null,
    });
    await store.submit(order, "submit", 45);
    expect(await store.finish(order)).toEqual([]);
    for (const c of await store.pendingCommands()) await store.markDone(c.id);
    expect(await store.finish(order)).toEqual([]);
    expect(await store.getVisit(order)).not.toBeNull();
    await store.markSubmitted(order);
    expect(await store.finish(order)).toEqual(["file:///photos/photo-1.jpg"]);
    expect(await store.getVisit(order)).toBeNull();
    expect(await store.commandsOf(order)).toEqual([]);
  });
});

describe("kept for a visit across restarts", () => {
  it("the order detail snapshot (for the visit screens without a connection)", async () => {
    await start();
    expect(await store.orderSnapshot(order)).toBeNull();
    await store.saveOrderSnapshot(order, { id: order, checklist: [{ id: "item-1" }] });
    expect(await store.orderSnapshot(order)).toEqual({ id: order, checklist: [{ id: "item-1" }] });
    // Only for visits on this phone.
    await store.saveOrderSnapshot(otherOrder, { id: otherOrder });
    expect(await store.orderSnapshot(otherOrder)).toBeNull();
  });

  it("the camera target, so a photo returned after Android stopped the app finds its item", async () => {
    const target = {
      orderId: order,
      photoId: "p1",
      itemId: "item-1",
      roomId: "room-1",
      meterId: null,
    };
    await store.setCameraTarget(target);
    expect(await store.cameraTarget()).toEqual(target);
    expect(await createVisitStore(db, "tech-b", now).cameraTarget()).toBeNull();
    await store.setCameraTarget({ ...target, photoId: "p2" });
    expect((await store.cameraTarget())!.photoId).toBe("p2");
    await store.clearCameraTarget();
    expect(await store.cameraTarget()).toBeNull();
  });
});

describe("the call after an urgent finding (FA-32)", () => {
  it("is queued after the answer that raised the alert, in the visit's order", async () => {
    await start();
    await store.saveAnswer(order, "answer-1", { ...answer, urgency: "urgent" });
    await store.recordUrgentCall(order, "call-1", {
      itemId: answer.itemId,
      roomId: answer.roomId,
      calledAt: "2030-01-10T08:05:00Z",
    });
    expect((await store.pendingCommands()).map((c) => [c.type, c.id, c.payload])).toEqual([
      ["start", `start-${order}`, { latitude: 45.1, longitude: 17.2 }],
      ["answer", "answer-1", { ...answer, urgency: "urgent" }],
      [
        "urgentCall",
        "call-1",
        { itemId: answer.itemId, roomId: answer.roomId, calledAt: "2030-01-10T08:05:00Z" },
      ],
    ]);
  });

  it("only for a visit started on this phone", async () => {
    await expect(
      store.recordUrgentCall(order, "call-1", {
        itemId: answer.itemId,
        roomId: null,
        calledAt: "2030-01-10T08:05:00Z",
      }),
    ).rejects.toThrow(/not been started/);
  });
});
