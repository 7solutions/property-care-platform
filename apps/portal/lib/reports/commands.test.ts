import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  commandRoute,
  syncCommandTypes,
  type SyncCommand,
  type SyncCommandType,
} from "@pcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";
import type { ReportStorage } from "./storage";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("the service role is not used here");
  },
}));

const { handle } = await import("./api");
const { runBatch, runSingle } = await import("./commands");

// Field app PR 3a: every write of the report API runs through one executor (lib/reports/
// commands.ts), whether it comes as its single endpoint or inside POST /api/v1/sync. The
// Idempotency-Key store gives a repeated write the stored answer and refuses a key used for
// another request. The database side of the store is tested in packages/db (field-sync.test.ts).

const tenant = "00000000-0000-4000-8000-000000000001";
const property = "00000000-0000-4000-8000-000000000002";
const orderA = "00000000-0000-4000-8000-000000000003";
const orderB = "00000000-0000-4000-8000-000000000013";
const photo = "00000000-0000-4000-8000-000000000004";
const item = "00000000-0000-4000-8000-000000000005";
const meter = "00000000-0000-4000-8000-000000000006";
const reading = "00000000-0000-4000-8000-000000000007";

const session: Session = {
  userId: "00000000-0000-4000-8000-000000000008",
  email: null,
  tenantId: tenant,
  staffRole: "technician",
  aal: "aal2",
};

type DbError = { code?: string; message: string; details?: string };
type Stored = {
  method: string;
  path: string;
  body_hash: string;
  status: number;
  response: unknown;
};

/**
 * The caller's client: a work order in progress, a key store in memory, and a log of every
 * write (report rpcs and inserts), which is what reaches the database's rows.
 */
function fakeDb(options: { rpcErrors?: Record<string, DbError>; storeFails?: boolean } = {}) {
  const writes: unknown[] = [];
  const keys = new Map<string, Stored>();
  const orderRow = (id: string) => ({
    id,
    property_id: property,
    type: "visit",
    status: "in_progress",
    window_from: null,
    window_to: null,
    technician_id: session.userId,
    performed_by: session.userId,
    entered_by: session.userId,
    entered_via: "field_app",
    started_at: "2026-12-15T07:00:00.000Z",
    finished_at: null,
    time_spent_minutes: null,
    owner_note: null,
    published_at: null,
    published_by: null,
    reopen_reason: null,
    updated_at: "2026-12-15T07:30:00.000Z",
    checklist: [],
    property: { id: property, name: "Kuća", city: "Gradiška" },
  });
  const query = (table: string) => {
    let id: unknown = null;
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "then") {
            return (resolve: (value: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(resolve);
          }
          if (name === "eq") {
            return (column: string, value: unknown) => {
              if (column === "id") id = value;
              return builder;
            };
          }
          if (name === "maybeSingle") {
            return () =>
              Promise.resolve({
                data: table === "work_order" ? orderRow(id as string) : null,
                error: null,
              });
          }
          if (name === "insert") {
            return (values: unknown) => {
              writes.push(["insert", table, values]);
              return Promise.resolve({ error: null });
            };
          }
          return () => builder;
        },
      },
    );
    return builder;
  };
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "idempotent_response") {
      const stored = keys.get(args.p_key as string);
      return { data: stored ? [stored] : [], error: null };
    }
    if (name === "save_idempotent_response") {
      if (options.storeFails) return { data: null, error: { code: "XX000", message: "down" } };
      const key = args.p_key as string;
      if (!keys.has(key)) {
        keys.set(key, {
          method: args.p_method as string,
          path: args.p_path as string,
          body_hash: args.p_body_hash as string,
          status: args.p_status as number,
          response: JSON.parse(JSON.stringify(args.p_response)),
        });
      }
      return { data: [keys.get(key)], error: null };
    }
    writes.push(["rpc", name, args]);
    const error = options.rpcErrors?.[name];
    if (error) return { data: null, error };
    if (name === "work_order_photo_answer") return { data: "answer-id", error: null };
    if (name === "record_urgent_call") {
      return { data: args.p_item_id === item ? "2026-12-15T07:41:00+00:00" : null, error: null };
    }
    return { data: name === "submit_work_order" ? "completed" : "in_progress", error: null };
  });
  const storage: ReportStorage = {
    createSignedUploadUrl: async () => ({ signedUrl: "https://upload" }),
    info: async () => ({ size: 1000, contentType: "image/jpeg" }),
    remove: async () => {},
    viewUrls: async () => new Map(),
  };
  return { caller: { supabase: { from: query, rpc } as never, session, storage }, writes, keys };
}

/** One example body per command type: what the app sends. */
const bodies: Record<SyncCommandType, unknown> = {
  start: { latitude: 45.14, longitude: 17.25 },
  answers: { answers: [{ itemId: item, roomId: null, result: "ok" }] },
  meterReadings: { readings: [{ id: reading, meterId: meter, value: 120, photoId: photo }] },
  photo: {
    photoId: photo,
    itemId: item,
    roomId: null,
    takenAt: "2026-12-15T07:40:00.000Z",
    latitude: null,
    longitude: null,
  },
  removePhoto: undefined,
  submit: { timeSpentMinutes: 45 },
  urgentCall: { itemId: item, roomId: null, calledAt: "2026-12-15T07:41:00.000Z" },
};

const commandOf = (
  type: SyncCommandType,
  id: string,
  workOrderId = orderA,
  body = bodies[type],
): SyncCommand =>
  type === "removePhoto"
    ? { id, type, workOrderId, photoId: photo, body }
    : { id, type, workOrderId, body };

/** The single endpoint, as its route runs it (handle: status and JSON body). */
async function single(
  db: ReturnType<typeof fakeDb>,
  type: SyncCommandType,
  options: { key?: string | null; body?: unknown; workOrderId?: string } = {},
) {
  const workOrderId = options.workOrderId ?? orderA;
  const route = commandRoute({ type, workOrderId, photoId: photo });
  const body = options.body === undefined ? bodies[type] : options.body;
  const headers: Record<string, string> = {};
  if (options.key !== null) headers["Idempotency-Key"] = options.key ?? `single-${type}`;
  const request = new Request(`http://localhost${route.path}`, {
    method: route.method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await handle(
    request,
    (caller) => runSingle(caller, request, { type, workOrderId, photoId: photo }),
    async () => db.caller,
  );
  return { status: response.status, body: await response.json() };
}

const writesOf = (db: ReturnType<typeof fakeDb>) => JSON.parse(JSON.stringify(db.writes));

describe("the sync batch and the single endpoints are one implementation", () => {
  it.each(syncCommandTypes)("%s: the same writes and the same answer", async (type) => {
    const one = fakeDb();
    const viaSingle = await single(one, type, { key: "k-1" });
    const batch = fakeDb();
    const viaBatch = await runBatch(batch.caller, { commands: [commandOf(type, "k-1")] });
    expect(viaSingle.status).toBe(200);
    expect(viaBatch.results).toEqual([{ id: "k-1", status: 200, body: viaSingle.body }]);
    expect(writesOf(batch)).toEqual(writesOf(one));
    expect(writesOf(one).length).toBeGreaterThan(0);
    // And the key's stored request is the same: a retry may come either way.
    expect([...batch.keys.entries()]).toEqual([...one.keys.entries()]);
  });

  it("the same refusal for an invalid body", async () => {
    const one = fakeDb();
    const viaSingle = await single(one, "answers", { body: { answers: [] } });
    const batch = fakeDb();
    const viaBatch = await runBatch(batch.caller, {
      commands: [commandOf("answers", "k", orderA, { answers: [] })],
    });
    expect(viaSingle).toEqual({
      status: 400,
      body: {
        code: "invalid",
        message: "The body is not valid",
        details: { fields: { answers: "required" } },
        reason: "invalid_body",
      },
    });
    expect(viaBatch.results).toEqual([{ id: "k", status: 400, body: viaSingle.body }]);
  });

  it("the same refusal from the database, with its reason code", async () => {
    const error = { code: "55000", message: "The work order is not in progress" };
    const one = fakeDb({ rpcErrors: { save_checklist_answers: error } });
    const viaSingle = await single(one, "answers");
    const batch = fakeDb({ rpcErrors: { save_checklist_answers: error } });
    const viaBatch = await runBatch(batch.caller, { commands: [commandOf("answers", "k")] });
    expect(viaSingle).toEqual({
      status: 409,
      body: {
        code: "conflict",
        message: "The work order is not in progress",
        details: null,
        reason: "not_in_progress",
      },
    });
    expect(viaBatch.results).toEqual([{ id: "k", status: 409, body: viaSingle.body }]);
  });

  it("every write route runs its command through the executor, with the shared method", () => {
    const api = join(import.meta.dirname, "../../app/api/v1");
    for (const type of syncCommandTypes) {
      const { method, path } = commandRoute({ type, workOrderId: "[id]", photoId: "[photoId]" });
      const file = join(api, path.replace("/api/v1/", ""), "route.ts");
      const source = readFileSync(file, "utf8");
      expect(source, file).toContain(`export function ${method}(`);
      expect(source, file).toContain(`commandEndpoint(request, "${type}"`);
      expect(source, file).not.toMatch(/readBody|lib\/reports\/service/);
    }
  });
});

describe("the call after an urgent finding (FA-32)", () => {
  it("records the tap on the finding's alert, without reading the report again", async () => {
    const db = fakeDb();
    expect(await single(db, "urgentCall")).toEqual({
      status: 200,
      body: { calledOfficeAt: "2026-12-15T07:41:00.000Z" },
    });
    expect(writesOf(db)).toEqual([
      [
        "rpc",
        "record_urgent_call",
        {
          p_id: orderA,
          p_item_id: item,
          p_room_id: null,
          p_called_at: "2026-12-15T07:41:00.000Z",
        },
      ],
    ]);
  });

  it("a finding without an alert (not urgent any more, or the office's): null, not an error", async () => {
    const db = fakeDb();
    const other = "00000000-0000-4000-8000-000000000099";
    expect(
      await single(db, "urgentCall", {
        body: { itemId: other, roomId: null, calledAt: "2026-12-15T07:41:00.000Z" },
      }),
    ).toEqual({ status: 200, body: { calledOfficeAt: null } });
  });

  it("an invalid body and someone else's order are refused", async () => {
    expect(
      (await single(fakeDb(), "urgentCall", { body: { itemId: "x", calledAt: "now" } })).status,
    ).toBe(400);
    const notFound = fakeDb({
      rpcErrors: { record_urgent_call: { code: "P0002", message: "Work order not found" } },
    });
    expect((await single(notFound, "urgentCall")).status).toBe(404);
  });
});

describe("the Idempotency-Key", () => {
  it("a repeated write gets the stored answer and writes nothing again", async () => {
    const db = fakeDb();
    const first = await single(db, "answers", { key: "same" });
    const writes = db.writes.length;
    // The app resends the same body, its keys in another order.
    const again = await single(db, "answers", {
      key: "same",
      body: { answers: [{ result: "ok", roomId: null, itemId: item }] },
    });
    expect(again).toEqual(first);
    expect(db.writes.length).toBe(writes);
  });

  it("the same key for another request is refused (422) and nothing is written", async () => {
    const db = fakeDb();
    await single(db, "answers", { key: "same" });
    const writes = db.writes.length;
    const otherBody = await single(db, "answers", {
      key: "same",
      body: { answers: [{ itemId: item, roomId: null, result: "issue", note: "Vlaga" }] },
    });
    const otherOrder = await single(db, "answers", { key: "same", workOrderId: orderB });
    const otherEndpoint = await single(db, "submit", { key: "same" });
    for (const refused of [otherBody, otherOrder, otherEndpoint]) {
      expect(refused).toEqual({
        status: 422,
        body: {
          code: "idempotency_key_reused",
          message: "The Idempotency-Key was used for another request",
          details: null,
          reason: "idempotency_key_reused",
        },
      });
    }
    expect(db.writes.length).toBe(writes);
  });

  it("a key sent once alone and again in a batch is the same write", async () => {
    const db = fakeDb();
    const first = await single(db, "submit", { key: "cmd-7" });
    const writes = db.writes.length;
    const batch = await runBatch(db.caller, { commands: [commandOf("submit", "cmd-7")] });
    expect(batch.results).toEqual([{ id: "cmd-7", status: 200, body: first.body }]);
    expect(db.writes.length).toBe(writes);
  });

  it("a refusal is not stored: the same command runs again later", async () => {
    const error = { code: "P0002", message: "Work order not found" };
    const db = fakeDb({ rpcErrors: { save_checklist_answers: error } });
    const refused = await single(db, "answers", { key: "later" });
    expect(refused.status).toBe(404);
    expect(refused.body.reason).toBe("work_order_not_found");
    expect(db.keys.size).toBe(0);
    const calls = db.writes.length;
    await single(db, "answers", { key: "later" });
    expect(db.writes.length).toBe(calls + 1);
  });

  it("without a key the write runs every time and nothing is stored", async () => {
    const db = fakeDb();
    await single(db, "answers", { key: null });
    await single(db, "answers", { key: null });
    expect(db.writes.filter((w) => (w as string[])[1] === "save_checklist_answers")).toHaveLength(
      2,
    );
    expect(db.keys.size).toBe(0);
  });

  it("an invalid key header is refused before anything runs", async () => {
    const db = fakeDb();
    const refused = await single(db, "answers", { key: "with space" });
    expect(refused).toEqual({
      status: 400,
      body: {
        code: "invalid",
        message: "The Idempotency-Key is not valid",
        details: null,
        reason: "invalid_idempotency_key",
      },
    });
    expect(db.writes).toEqual([]);
  });

  it("the write's answer still comes back when storing it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = fakeDb({ storeFails: true });
    const answer = await single(db, "answers", { key: "lost" });
    expect(answer.status).toBe(200);
    expect(answer.body.workOrder.id).toBe(orderA);
  });
});

describe("POST /api/v1/sync", () => {
  it("runs the commands in order and answers each", async () => {
    const db = fakeDb();
    const result = await runBatch(db.caller, {
      commands: [commandOf("start", "c1"), commandOf("answers", "c2"), commandOf("submit", "c3")],
    });
    expect(result.results.map((r) => [r.id, r.status])).toEqual([
      ["c1", 200],
      ["c2", 200],
      ["c3", 200],
    ]);
    expect(db.writes.map((w) => (w as string[])[1])).toEqual([
      "start_work_order",
      "save_checklist_answers",
      "submit_work_order",
    ]);
  });

  it("after a refused command the rest of that order waits; other orders go on", async () => {
    const db = fakeDb({
      rpcErrors: { save_checklist_answers: { code: "23514", message: "The meter is not active" } },
    });
    const result = await runBatch(db.caller, {
      commands: [
        commandOf("answers", "a1"),
        commandOf("submit", "a2"),
        commandOf("submit", "b1", orderB),
      ],
    });
    expect(result.results).toEqual([
      {
        id: "a1",
        status: 400,
        body: {
          code: "invalid",
          message: "The meter is not active",
          details: null,
          reason: "meter_inactive",
        },
      },
      {
        id: "a2",
        status: 424,
        body: {
          code: "skipped",
          message: "An earlier command of this work order was not accepted",
          details: { commandId: "a1" },
          reason: "earlier_command_failed",
        },
      },
      { id: "b1", status: 200, body: expect.objectContaining({ workOrder: expect.anything() }) },
    ]);
    expect(db.writes.map((w) => (w as string[])[1])).toEqual([
      "save_checklist_answers",
      "submit_work_order",
    ]);
  });

  it("when the service fails, nothing after it runs", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = fakeDb({ rpcErrors: { start_work_order: { code: "XX000", message: "down" } } });
    const result = await runBatch(db.caller, {
      commands: [commandOf("start", "s1"), commandOf("answers", "s2", orderB)],
    });
    expect(
      result.results.map((r) => [r.id, r.status, (r.body as { reason: string }).reason]),
    ).toEqual([
      ["s1", 500, "unavailable"],
      ["s2", 424, "earlier_command_failed"],
    ]);
    expect(db.writes.map((w) => (w as string[])[1])).toEqual(["start_work_order"]);
  });
});
