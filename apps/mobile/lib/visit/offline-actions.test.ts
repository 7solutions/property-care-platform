import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, type ApiClient } from "../api/client";
import type { SyncOrdersResult } from "../offline/sync";
import { createCommandExecutor } from "./executor";
import { retryDelayMs, runQueue } from "./runner";
import { createVisitService } from "./service";
import type { SqlDb } from "./sql";
import { createVisitStore, type Command, type VisitStore } from "./store";
import { createTestLocalDb } from "./test-db";

const order = "00000000-0000-4000-8000-00000000000a";
let db: SqlDb & { close(): void };
let store: VisitStore;
let clock: Date;

beforeEach(async () => {
  db = await createTestLocalDb();
  clock = new Date("2030-01-10T09:00:00Z");
  store = createVisitStore(db, "tech-a", () => clock);
});
afterEach(() => db.close());

const start = () =>
  store.start(order, "c-start", {
    startedAt: clock.toISOString(),
    latitude: null,
    longitude: null,
  });

const photo = (id: string, meterId: string | null = null) => ({
  id,
  itemId: meterId ? null : "item-1",
  roomId: null,
  meterId,
  fileUri: `file:///${id}.jpg`,
  takenAt: clock.toISOString(),
  latitude: null,
  longitude: null,
});

describe("removing one's own photo before submit", () => {
  it("hides it at once and queues DELETE after the upload, keeping the file until then", async () => {
    await start();
    await store.addPhoto(order, "c-photo", photo("p1"));
    await store.removePhoto(order, "c-remove", "p1");
    expect((await store.getVisit(order))?.photos).toEqual([]);
    const pending = await store.pendingCommands();
    expect(pending.map((c) => c.type)).toEqual(["start", "photo", "removePhoto"]);
    expect(pending[2]!.payload).toEqual({ photoId: "p1" });
  });

  it("a meter photo is taken off the reading as well (the server does the same)", async () => {
    await start();
    await store.addPhoto(order, "c-photo", photo("p1", "meter-1"));
    await store.saveReading(order, "c-reading", {
      id: "r1",
      meterId: "meter-1",
      value: 12,
      photoId: "p1",
      readAt: clock.toISOString(),
      warning: null,
    });
    await store.removePhoto(order, "c-remove", "p1");
    expect((await store.getVisit(order))?.readings[0]?.photoId).toBeNull();
  });

  it("the executor sends DELETE /photos/{photoId} with the command id as Idempotency-Key", async () => {
    const calls: unknown[] = [];
    const api: ApiClient = {
      get: async () => {
        throw new Error("no reads");
      },
      send: async (method, path, schema, options) => {
        calls.push([method, path, options?.idempotencyKey]);
        return schema.parse({ workOrder: { id: order, status: "in_progress" } });
      },
    };
    const execute = createCommandExecutor({ api, upload: async () => ({ status: 200 }) });
    await execute({
      id: "c-remove",
      orderId: order,
      seq: 1,
      type: "removePhoto",
      payload: { photoId: "p1" },
      state: "pending",
      attempts: 0,
      error: null,
    } as Command);
    expect(calls).toEqual([["DELETE", `/api/v1/work-orders/${order}/photos/p1`, "c-remove"]]);
  });

  it("a removed photo's file is deleted with the rest when the visit is finished", async () => {
    await start();
    await store.addPhoto(order, "c-photo", photo("p1"));
    await store.removePhoto(order, "c-remove", "p1");
    await store.submit(order, "c-submit", 30);
    for (const command of await store.pendingCommands()) await store.markDone(command.id);
    await store.markSubmitted(order);
    expect(await store.finish(order)).toEqual(["file:///p1.jpg"]);
  });
});

describe("'Odbaci lokalne podatke' (only for a cancelled order)", () => {
  it("is refused while the order is not cancelled", async () => {
    await start();
    expect(await store.discard(order)).toBeNull();
    await store.setBlocked(order, "unassigned");
    expect(await store.discard(order)).toBeNull();
    expect(await store.getVisit(order)).not.toBeNull();
  });

  it("removes the draft and its commands and returns the photo files to delete", async () => {
    await start();
    await store.addPhoto(order, "c-photo", photo("p1"));
    await store.setBlocked(order, "cancelled");
    expect(await store.discard(order)).toEqual(["file:///p1.jpg"]);
    expect(await store.getVisit(order)).toBeNull();
    expect(await store.unsent()).toEqual({ pending: 0, failed: 0 });
  });
});

describe("waiting longer after every failed try", () => {
  it("grows from 30 s to at most 15 min", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelayMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000,
    ]);
  });

  it("the timer leaves a waiting command alone; a forced run (reconnect, foreground) does not", async () => {
    await start();
    let calls = 0;
    const execute = async () => {
      calls++;
      throw offline();
    };
    expect((await runQueue(store, execute)).stopped).toBe("connection");
    expect(calls).toBe(1);
    clock = new Date(clock.getTime() + 10_000);
    expect((await runQueue(store, execute, { force: false })).stopped).toBe("waiting");
    expect(calls).toBe(1);
    clock = new Date(clock.getTime() + 25_000);
    await runQueue(store, execute, { force: false });
    expect(calls).toBe(2);
    await runQueue(store, execute, { force: true });
    expect(calls).toBe(3);
  });

  it("a sent command forgets the waiting time", async () => {
    await start();
    await runQueue(store, async () => {
      throw offline();
    });
    await runQueue(store, async () => {});
    expect(await store.unsent()).toEqual({ pending: 0, failed: 0 });
  });
});

describe("the visit service also brings the orders up to date", () => {
  const nothing: SyncOrdersResult = { officeChanges: [], blocked: [], reassigned: [] };

  const make = (pullOrders: () => Promise<SyncOrdersResult>, sent: string[] = []) =>
    createVisitService({
      store,
      execute: async (command) => void sent.push(command.type),
      deleteFile: async () => {},
      newId: (() => {
        let n = 0;
        return () => `id-${++n}`;
      })(),
      now: () => clock,
      pullOrders,
    });

  it("after the queue, and says when it could not", async () => {
    const steps: string[] = [];
    const service = make(async () => {
      steps.push("pull");
      return nothing;
    }, steps);
    await start();
    await service.sync();
    expect(steps).toEqual(["start", "pull"]);
    expect(service.ordersError()).toBeNull();

    const failing = make(async () => {
      throw offline();
    });
    await failing.sync();
    expect(failing.ordersError()?.kind).toBe("offline");
  });

  it("sends again when an order was assigned back", async () => {
    const sent: string[] = [];
    await start();
    await store.setBlocked(order, "unassigned");
    let first = true;
    const service = make(async () => {
      if (!first) return nothing;
      first = false;
      await store.retry(order);
      return { ...nothing, reassigned: [order] };
    }, sent);
    await service.sync();
    expect(sent).toEqual(["start"]);
  });

  it("hands the result to whoever tells the technician (notifications)", async () => {
    const heard: SyncOrdersResult[] = [];
    const change = { orderId: order, fields: ["window" as const], propertyName: "Kuća" };
    const service = createVisitService({
      store,
      execute: async () => {},
      deleteFile: async () => {},
      newId: () => "x",
      now: () => clock,
      pullOrders: async () => ({ ...nothing, officeChanges: [change] }),
      onOrders: (result) => void heard.push(result),
    });
    await service.sync();
    expect(heard[0]?.officeChanges).toEqual([change]);
  });

  it("discards a cancelled order's data and deletes its photo files", async () => {
    const deleted: string[] = [];
    await start();
    await store.addPhoto(order, "c-photo", photo("p1"));
    await store.setBlocked(order, "cancelled");
    const service = createVisitService({
      store,
      execute: async () => {},
      deleteFile: async (uri) => void deleted.push(uri),
      newId: () => "x",
      now: () => clock,
    });
    expect(await service.discard(order)).toBe(true);
    expect(deleted).toEqual(["file:///p1.jpg"]);
  });
});

function offline() {
  return new ApiError("offline", null, "Network request failed");
}
