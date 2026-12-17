import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { createVisitService, type VisitService } from "./service";
import type { SqlDb } from "./sql";
import { createVisitStore, type Command, type VisitStore } from "./store";
import { createTestLocalDb } from "./test-db";

let db: SqlDb & { close(): void };
let store: VisitStore;
let sent: Command[];
let failNext: Error | null;
let deleted: string[];
let ids: number;
let service: VisitService;

const at = new Date("2030-01-10T09:00:00Z");

beforeEach(async () => {
  db = await createTestLocalDb();
  store = createVisitStore(db, "tech-a", () => at);
  sent = [];
  failNext = null;
  deleted = [];
  ids = 0;
  service = createVisitService({
    store,
    execute: async (command) => {
      if (failNext) {
        const error = failNext;
        failNext = null;
        throw error;
      }
      sent.push(command);
    },
    deleteFile: async (uri) => void deleted.push(uri),
    newId: () => `id-${++ids}`,
    now: () => at,
  });
});
afterEach(() => db.close());

const order = "order-1";
const okAnswer = {
  itemId: "item-1",
  roomId: null,
  result: "ok" as const,
  note: null,
  urgency: null,
  resolvedOnSite: false,
};

describe("every action is saved first, then sent", () => {
  it("start and answer go out at once while online, with ids made on the phone", async () => {
    await service.start(order, { latitude: 45.1, longitude: 17.2 });
    await service.answer(order, okAnswer);
    await service.idle();
    expect(sent.map((c) => [c.type, c.id])).toEqual([
      ["start", "id-1"],
      ["answer", "id-2"],
    ]);
    expect(await service.unsent()).toEqual({ pending: 0, failed: 0 });
  });

  it("offline: the change is kept on the phone and sent on the next sync", async () => {
    failNext = new ApiError("offline", null, "Network request failed");
    await service.start(order, null);
    await service.idle();
    expect(sent).toEqual([]);
    expect(await service.get(order)).toMatchObject({ startedAt: at.toISOString() });
    expect(await service.unsent()).toEqual({ pending: 1, failed: 0 });
    await service.sync();
    expect(sent.map((c) => c.type)).toEqual(["start"]);
  });

  it("listeners hear about every change and every finished sync", async () => {
    const listener = vi.fn();
    const stop = service.subscribe(listener);
    await service.start(order, null);
    await service.idle();
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(2);
    stop();
  });

  it("one sync at a time: a second call while one runs does not send anything twice", async () => {
    await store.start(order, "s1", {
      startedAt: at.toISOString(),
      latitude: null,
      longitude: null,
    });
    await Promise.all([service.sync(), service.sync(), service.sync()]);
    expect(sent.map((c) => c.id)).toEqual(["s1"]);
  });
});

describe("meter readings (FA-26)", () => {
  const meter = {
    id: "meter-1",
    history: [
      { value: 20, readAt: "2030-01-01T09:00:00Z" },
      { value: 10, readAt: "2029-12-02T09:00:00Z" },
    ],
  };

  it("warns at once with the shared rule and keeps one reading id per meter", async () => {
    await service.start(order, null);
    expect(await service.saveReading(order, meter, 80, null)).toBe("unusual");
    expect(await service.saveReading(order, meter, 25, "photo-1")).toBeNull();
    expect(await service.saveReading(order, meter, 5, null)).toBe("decreased");
    await service.idle();
    const readings = sent.filter((c) => c.type === "reading").map((c) => c.payload);
    expect(new Set(readings.map((r) => (r as { id: string }).id)).size).toBe(1);
    expect((await service.get(order))!.readings).toEqual([
      expect.objectContaining({ meterId: "meter-1", value: 5, warning: "decreased" }),
    ]);
  });
});

describe("submitting", () => {
  it("after the server accepts it, the draft and its photo files are removed from the phone", async () => {
    await service.start(order, null);
    await service.addPhoto(order, {
      id: "photo-1",
      itemId: "item-1",
      roomId: null,
      meterId: null,
      fileUri: "file:///doc/photos/photo-1.jpg",
      takenAt: at.toISOString(),
      latitude: null,
      longitude: null,
    });
    await service.submit(order, 40);
    await service.idle();
    expect(sent.map((c) => c.type)).toEqual(["start", "photo", "submit"]);
    expect(deleted).toEqual(["file:///doc/photos/photo-1.jpg"]);
    expect(await service.get(order)).toBeNull();
  });

  it("a refused submit keeps everything and says why", async () => {
    await service.start(order, null);
    await service.idle();
    failNext = new ApiError("badRequest", 422, "The report is incomplete", "incomplete", {
      missingAnswers: [{ itemId: "item-1", roomId: null }],
      missingPhotos: [],
    });
    await service.submit(order, 40);
    await service.idle();
    expect(deleted).toEqual([]);
    expect(await service.get(order)).not.toBeNull();
    expect(await service.lastSubmitError(order)).toMatchObject({
      code: "incomplete",
      details: { missingAnswers: [{ itemId: "item-1", roomId: null }] },
    });
  });
});

describe("a visit already in progress on the server (another phone, a reinstall)", () => {
  it("is taken over as the local draft, photos linked to their item and room", async () => {
    await service.adopt(order, {
      workOrder: { status: "in_progress", startedAt: "2030-01-10T08:00:00Z" },
      answers: [
        {
          id: "ans-1",
          itemId: "item-1",
          roomId: "room-1",
          result: "issue",
          note: "Vlaga",
          urgency: "high",
          resolvedOnSite: false,
        },
      ],
      readings: [
        {
          id: "r1",
          meterId: "m1",
          value: 12,
          photoId: null,
          readAt: "2030-01-10T08:10:00Z",
          warning: null,
        },
      ],
      photos: [
        {
          id: "photo-1",
          roomId: "room-1",
          answerId: "ans-1",
          takenAt: null,
          createdAt: "2030-01-10T08:05:00Z",
        },
      ],
    });
    const visit = await service.get(order);
    expect(visit).toMatchObject({
      startedAt: "2030-01-10T08:00:00Z",
      answers: [{ itemId: "item-1", roomId: "room-1", result: "issue", note: "Vlaga" }],
      readings: [{ id: "r1", meterId: "m1", value: 12 }],
      photos: [
        {
          id: "photo-1",
          itemId: "item-1",
          roomId: "room-1",
          fileUri: null,
          takenAt: "2030-01-10T08:05:00Z",
        },
      ],
    });
    expect(await service.unsent()).toEqual({ pending: 0, failed: 0 });
  });
});

describe("the call after an urgent finding (FA-32)", () => {
  it("is saved with the phone's time and sent after the answer", async () => {
    await service.start(order, null);
    await service.answer(order, {
      itemId: "item-1",
      roomId: null,
      result: "issue",
      note: "Pukla cijev",
      urgency: "urgent",
      resolvedOnSite: false,
    });
    await service.urgentCall(order, "item-1", null);
    await service.idle();
    expect(sent.map((c) => c.type)).toEqual(["start", "answer", "urgentCall"]);
    expect(sent[2]!.payload).toEqual({
      itemId: "item-1",
      roomId: null,
      calledAt: at.toISOString(),
    });
  });
});
