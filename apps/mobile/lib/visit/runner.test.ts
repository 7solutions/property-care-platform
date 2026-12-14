import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { LocalFileError } from "./executor";
import { runQueue } from "./runner";
import type { SqlDb } from "./sql";
import { createVisitStore, type Command, type VisitStore } from "./store";
import { createTestLocalDb } from "./test-db";

let db: SqlDb & { close(): void };
let store: VisitStore;

beforeEach(async () => {
  db = await createTestLocalDb();
  store = createVisitStore(db, "tech-a");
});
afterEach(() => db.close());

const answer = (itemId: string) => ({
  itemId,
  roomId: null,
  result: "ok" as const,
  note: null,
  urgency: null,
  resolvedOnSite: false,
});

/** Two orders started, a few answers each, in this order: s1, s2, a1, b1, a2. */
async function twoVisits() {
  const start = { startedAt: "2030-01-10T08:00:00Z", latitude: null, longitude: null };
  await store.start("o1", "s1", start);
  await store.start("o2", "s2", start);
  await store.saveAnswer("o1", "a1", answer("i1"));
  await store.saveAnswer("o2", "b1", answer("i1"));
  await store.saveAnswer("o1", "a2", answer("i2"));
}

/** An executor that records what it sent and fails where `failures` says. */
function executor(failures: Record<string, Error> = {}) {
  const sent: string[] = [];
  const execute = async (command: Command) => {
    const failure = failures[command.id];
    if (failure) throw failure;
    sent.push(command.id);
  };
  return { sent, execute };
}

const states = async (orderId: string) =>
  (await store.commandsOf(orderId)).map((c) => `${c.id}:${c.state}`);

describe("the queue sends commands in the order they were made", () => {
  it("everything, marking each done", async () => {
    await twoVisits();
    const { sent, execute } = executor();
    expect(await runQueue(store, execute)).toEqual({ stopped: null, submitted: [] });
    expect(sent).toEqual(["s1", "s2", "a1", "b1", "a2"]);
    expect(await store.unsent()).toEqual({ pending: 0, failed: 0 });
  });

  it("no connection or server trouble: stops, the command stays pending for the next run", async () => {
    await twoVisits();
    const { sent, execute } = executor({
      a1: new ApiError("offline", null, "Network request failed"),
    });
    expect(await runQueue(store, execute)).toEqual({ stopped: "connection", submitted: [] });
    expect(sent).toEqual(["s1", "s2"]);
    const [a1] = (await store.commandsOf("o1")).filter((c) => c.id === "a1");
    expect(a1).toMatchObject({ state: "pending", attempts: 1, error: { kind: "offline" } });
    expect(await store.unsent()).toEqual({ pending: 3, failed: 0 });
  });

  it("a refused session stops the run", async () => {
    await twoVisits();
    const { sent, execute } = executor({ s1: new ApiError("unauthorized", 401, "Not signed in") });
    expect((await runQueue(store, execute)).stopped).toBe("unauthorized");
    expect(sent).toEqual([]);
  });
});

describe("an order reassigned or cancelled during the visit (403/404)", () => {
  it.each([
    ["forbidden", 403],
    ["notFound", 404],
  ] as const)(
    "%s: that order is blocked, its data and commands kept; other orders go on",
    async (kind, status) => {
      await twoVisits();
      const { sent, execute } = executor({
        a1: new ApiError(kind, status, "Work order not found"),
      });
      expect(await runQueue(store, execute)).toEqual({ stopped: null, submitted: [] });
      expect(sent).toEqual(["s1", "s2", "b1"]);
      const visit = await store.getVisit("o1");
      expect(visit).toMatchObject({ blocked: "unassigned" });
      expect(visit!.answers).toHaveLength(2);
      expect(await states("o1")).toEqual(["s1:done", "a1:pending", "a2:pending"]);
    },
  );

  it("stays stopped on later runs until the technician tries again", async () => {
    await twoVisits();
    await runQueue(store, executor({ a1: new ApiError("notFound", 404, "x") }).execute);
    const later = executor();
    await runQueue(store, later.execute);
    expect(later.sent).toEqual([]);
    await store.retry("o1");
    await runQueue(store, later.execute);
    expect(later.sent).toEqual(["a1", "a2"]);
  });
});

describe("a command the server refuses for good", () => {
  it("is marked failed with the server's reason; the queue goes on", async () => {
    await twoVisits();
    const details = { missingAnswers: [], missingPhotos: [{ itemId: "i1", roomId: null }] };
    const { sent, execute } = executor({
      a1: new ApiError("badRequest", 422, "The report is incomplete", "incomplete", details),
    });
    expect(await runQueue(store, execute)).toEqual({ stopped: null, submitted: [] });
    expect(sent).toEqual(["s1", "s2", "b1", "a2"]);
    const [a1] = (await store.commandsOf("o1")).filter((c) => c.id === "a1");
    expect(a1).toMatchObject({
      state: "failed",
      error: { kind: "badRequest", status: 422, code: "incomplete", details },
    });
    expect(await store.unsent()).toEqual({ pending: 0, failed: 1 });
  });

  it("a missing photo file is a local failure", async () => {
    await twoVisits();
    await runQueue(
      store,
      executor({ a2: new LocalFileError("The photo file is missing") }).execute,
    );
    const [a2] = (await store.commandsOf("o1")).filter((c) => c.id === "a2");
    expect(a2).toMatchObject({ state: "failed", error: { kind: "file" } });
  });
});

describe("submitting", () => {
  it("a submit the server accepted marks the visit submitted and is reported", async () => {
    await twoVisits();
    await store.submit("o1", "submit-1", 30);
    expect(await runQueue(store, executor().execute)).toEqual({
      stopped: null,
      submitted: ["o1"],
    });
    expect((await store.getVisit("o1"))!.submittedAt).not.toBeNull();
  });
});
