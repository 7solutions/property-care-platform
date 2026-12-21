import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { createOrderCache } from "../offline/orders";
import { createSerialDb } from "./serial-db";
import { createVisitService } from "./service";
import type { SqlDb } from "./sql";
import { createVisitStore, type Command } from "./store";
import { createTestLocalDb } from "./test-db";

// The field bug of 2026-12-16: tapping "U redu" on several items quickly gave "database is
// locked". Every write now goes through one queue on one connection (lib/visit/serial-db.ts).
// These run many saves at the same time as the queue sending (the executor marking commands
// done) and the order sync writing its copy, on a database whose every statement yields, so
// they really interleave, and check that nothing fails and nothing is lost.

const order = "order-1";
const at = new Date("2030-01-10T09:00:00Z");
let db: (SqlDb & { close(): void }) | null = null;
afterEach(() => db?.close());

const answerOf = (index: number) => ({
  itemId: `item-${index}`,
  roomId: index % 3 === 0 ? `room-${index % 2}` : null,
  result: "ok" as const,
  note: null,
  urgency: null,
  resolvedOnSite: false,
});

describe("many saves while the queue and the order sync write", () => {
  it("every answer and every command is stored and sent once, in order, with no error", async () => {
    db = await createTestLocalDb({ interleave: true });
    const store = createVisitStore(db, "tech-a", () => at);
    const cache = createOrderCache(db, "tech-a", () => at);
    const sent: Command[] = [];
    let ids = 0;
    let syncWrites = 0;
    const service = createVisitService({
      store,
      // The executor: a network round trip, then the runner marks the command done.
      execute: async (command) => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        sent.push(command);
      },
      deleteFile: async () => {},
      newId: () => `cmd-${++ids}`,
      now: () => at,
      // The order sync: writes the copy and the cursor between the queue's writes.
      pullOrders: async () => {
        for (let page = 0; page < 3; page++) {
          await cache.setCursor(`2030-01-10T09:00:0${page}.000Z`);
          await cache.saveMe({
            id: "00000000-0000-4000-8000-0000000000aa",
            fullName: "Marko",
            email: null,
            role: "technician",
            tenantId: null,
            phones: { office: null },
            phone: null,
            appLanguage: null,
            pushEnabled: true,
            officeLocation: null,
          });
          syncWrites++;
        }
        return { officeChanges: [], blocked: [], reassigned: [] };
      },
    });

    await service.start(order, null);
    const count = 60;
    const saves = Array.from({ length: count }, (_, index) =>
      service.answer(order, answerOf(index)),
    );
    // Syncs started by hand (pull to refresh, the app coming to the front) in the middle.
    const syncs = [service.sync(), service.sync({ force: false })];
    const results = await Promise.allSettled([...saves, ...syncs]);
    await service.idle();
    await service.sync();

    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    const draft = await service.get(order);
    expect(draft!.answers).toHaveLength(count);
    expect(new Set(draft!.answers.map((a) => `${a.itemId}/${a.roomId ?? ""}`)).size).toBe(count);
    const commands = await store.commandsOf(order);
    expect(commands).toHaveLength(count + 1);
    expect(commands.every((c) => c.state === "done")).toBe(true);
    // Sent once each, in the order they were saved.
    expect(sent.map((c) => c.id)).toEqual(commands.map((c) => c.id));
    expect(sent.map((c) => c.seq)).toEqual([...sent.map((c) => c.seq)].sort((a, b) => a - b));
    expect(await service.unsent()).toEqual({ pending: 0, failed: 0 });
    expect(syncWrites).toBeGreaterThan(0);
  });

  it("two handles on one connection (screens and background task) never interleave a transaction", async () => {
    db = await createTestLocalDb({ interleave: true });
    const screens = createVisitStore(db, "tech-a", () => at);
    await screens.start(order, "start", {
      startedAt: at.toISOString(),
      latitude: null,
      longitude: null,
    });
    const writes = Array.from({ length: 30 }, (_, index) =>
      index % 2 === 0
        ? screens.saveAnswer(order, `a-${index}`, answerOf(index))
        : screens.markDone("start"),
    );
    await Promise.all(writes);
    expect((await screens.getVisit(order))!.answers).toHaveLength(15);
  });
});

describe("a write that fails", () => {
  it("rolls back alone; the next ones still run (the queue is not stuck)", async () => {
    let failNext = false;
    const raw = await createTestLocalDb();
    db = raw;
    const flaky = createSerialDb({
      exec: (sql) => raw.exec(sql),
      run: async (sql, params) => {
        if (failNext && sql.startsWith("INSERT INTO visit_answer")) {
          failNext = false;
          throw new Error("disk I/O error");
        }
        await raw.run(sql, params);
      },
      all: (sql, params) => raw.all(sql, params),
      first: (sql, params) => raw.first(sql, params),
    });
    // The raw handle is itself queued; the flaky one sits on top of it like the app's on expo.
    const store = createVisitStore(flaky, "tech-a", () => at);
    await store.start(order, "start", {
      startedAt: at.toISOString(),
      latitude: null,
      longitude: null,
    });
    failNext = true;
    const results = await Promise.allSettled([
      store.saveAnswer(order, "a-1", answerOf(1)),
      store.saveAnswer(order, "a-2", answerOf(2)),
    ]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"]);
    const visit = await store.getVisit(order);
    expect(visit!.answers.map((a) => a.itemId)).toEqual(["item-2"]);
    // Nothing half-stored: no command for the failed answer.
    expect((await store.commandsOf(order)).map((c) => c.id)).toEqual(["start", "a-2"]);
  });

  it("sync never rejects: a storage failure stops the run and is tried again later", async () => {
    db = await createTestLocalDb();
    const store = createVisitStore(db, "tech-a", () => at);
    let broken = true;
    const service = createVisitService({
      store: {
        ...store,
        pendingCommands: async () => {
          if (broken) throw new Error("database disk image is malformed");
          return store.pendingCommands();
        },
      },
      execute: async () => {},
      deleteFile: async () => {},
      newId: () => "id",
      now: () => at,
    });
    await expect(service.sync()).resolves.toMatchObject({ stopped: "storage" });
    broken = false;
    await expect(service.sync()).resolves.toMatchObject({ stopped: null });
  });

  it("a network failure during the many saves keeps every command for the next sync", async () => {
    db = await createTestLocalDb({ interleave: true });
    const store = createVisitStore(db, "tech-a", () => at);
    let online = false;
    let ids = 0;
    const service = createVisitService({
      store,
      execute: async () => {
        if (!online) throw new ApiError("offline", null, "Network request failed");
      },
      deleteFile: async () => {},
      newId: () => `cmd-${++ids}`,
      now: () => at,
    });
    await service.start(order, null);
    await Promise.all(Array.from({ length: 20 }, (_, i) => service.answer(order, answerOf(i))));
    await service.idle();
    expect(await service.unsent()).toEqual({ pending: 21, failed: 0 });
    online = true;
    await service.sync();
    expect(await service.unsent()).toEqual({ pending: 0, failed: 0 });
  });
});
