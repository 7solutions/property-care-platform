import type { FieldOrderDetail, SyncResponse } from "@pcp/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiClient } from "../api/client";
import { ApiError } from "../api/client";
import type { SqlDb } from "../visit/sql";
import { createVisitStore, type VisitStore } from "../visit/store";
import { createTestLocalDb } from "../visit/test-db";
import { createOrderCache, type OrderCache } from "./orders";
import { syncOrders } from "./sync";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const property = "00000000-0000-4000-8000-0000000000f1";

function detail(id: string, overrides: Partial<FieldOrderDetail> = {}): FieldOrderDetail {
  return {
    id,
    type: "visit",
    status: "scheduled",
    priority: "normal",
    windowFrom: "2030-01-10T07:00:00.000Z",
    windowTo: "2030-01-10T09:00:00.000Z",
    updatedAt: "2030-01-09T10:00:00.000Z",
    description: null,
    property: {
      id: property,
      name: "Kuća Kozara",
      street: "Vidovdanska 1",
      city: "Gradiška",
      postalCode: null,
      latitude: null,
      longitude: null,
      type: "house",
      features: [],
      notes: null,
    },
    rooms: [],
    checklist: [],
    meters: [],
    hasAccessDetails: false,
    ...overrides,
  };
}

const answer = (changed: FieldOrderDetail[], extra: Partial<SyncResponse> = {}): SyncResponse => ({
  cursor: "2030-01-10T08:00:00.000Z",
  assigned: changed.map((order) => ({ id: order.id, updatedAt: order.updatedAt })),
  changed,
  more: false,
  cancelled: [],
  ...extra,
});

let db: SqlDb & { close(): void };
let cache: OrderCache;
let store: VisitStore;
let requests: string[];
let replies: (SyncResponse | ApiError)[];
let details: Map<string, FieldOrderDetail>;

const api: ApiClient = {
  async get(path, schema) {
    requests.push(path);
    if (path.startsWith("/api/v1/sync")) {
      const reply = replies.shift();
      if (!reply) throw new Error(`unexpected ${path}`);
      if (reply instanceof ApiError) throw reply;
      return schema.parse(reply);
    }
    const id = /work-orders\/([^/?]+)$/.exec(path)?.[1];
    const found = id ? details.get(id) : undefined;
    if (!found) throw new ApiError("notFound", 404, "Not found");
    return schema.parse(found);
  },
  async send() {
    throw new Error("no writes in these tests");
  },
};

const sync = () => syncOrders({ api, cache, store });

beforeEach(async () => {
  db = await createTestLocalDb();
  cache = createOrderCache(db, "tech-a");
  store = createVisitStore(db, "tech-a", () => new Date("2030-01-10T08:00:00Z"));
  requests = [];
  replies = [];
  details = new Map();
});
afterEach(() => db.close());

describe("the phone's copy of the assigned orders (FA-04)", () => {
  it("is filled by the first sync and read without the network", async () => {
    replies.push(answer([detail(A), detail(B, { windowFrom: null, windowTo: null })]));
    await sync();
    expect(requests).toEqual(["/api/v1/sync"]);
    expect((await cache.list()).map((order) => order.id).sort()).toEqual([A, B]);
    expect(await cache.get(A)).toMatchObject({ id: A, property: { name: "Kuća Kozara" } });
    expect(await cache.syncedAt()).toBe("2030-01-10T08:00:00.000Z");
  });

  it("asks for what changed since the last cursor, page by page", async () => {
    replies.push(answer([detail(A)], { cursor: "2030-01-10T08:00:00.000Z" }));
    await sync();
    const b = detail(B, { updatedAt: "2030-01-10T08:30:00.000Z" });
    replies.push({
      ...answer([b], { more: true, cursor: "2030-01-10T08:30:00.000Z" }),
      assigned: [
        { id: A, updatedAt: detail(A).updatedAt },
        { id: B, updatedAt: b.updatedAt },
      ],
    });
    replies.push({
      ...answer([], { cursor: "2030-01-10T09:00:00.000Z" }),
      assigned: [
        { id: A, updatedAt: detail(A).updatedAt },
        { id: B, updatedAt: b.updatedAt },
      ],
    });
    await sync();
    expect(requests.slice(1)).toEqual([
      "/api/v1/sync?since=2030-01-10T08%3A00%3A00.000Z",
      "/api/v1/sync?since=2030-01-10T08%3A30%3A00.000Z",
    ]);
    expect((await cache.list()).map((order) => order.id).sort()).toEqual([A, B]);
  });

  it("drops orders that are no longer assigned", async () => {
    replies.push(answer([detail(A), detail(B)]));
    await sync();
    replies.push({ ...answer([]), assigned: [{ id: A, updatedAt: detail(A).updatedAt }] });
    await sync();
    expect((await cache.list()).map((order) => order.id)).toEqual([A]);
    expect(await cache.get(B)).toBeNull();
  });

  it("fetches an assigned order it does not have, or has an older version of", async () => {
    replies.push(answer([detail(A)]));
    await sync();
    const newer = detail(A, { updatedAt: "2030-01-10T09:00:00.000Z", description: "Novo" });
    details.set(A, newer);
    details.set(C, detail(C));
    replies.push({
      ...answer([]),
      assigned: [
        { id: A, updatedAt: newer.updatedAt },
        { id: C, updatedAt: detail(C).updatedAt },
      ],
    });
    await sync();
    expect(requests).toContain(`/api/v1/work-orders/${A}`);
    expect(requests).toContain(`/api/v1/work-orders/${C}`);
    expect((await cache.get(A))?.description).toBe("Novo");
    expect(await cache.get(C)).not.toBeNull();
  });

  it("keeps the copy when the phone is offline", async () => {
    replies.push(answer([detail(A)]));
    await sync();
    replies.push(new ApiError("offline", null, "Network request failed"));
    await expect(sync()).rejects.toMatchObject({ kind: "offline" });
    expect((await cache.list()).map((order) => order.id)).toEqual([A]);
  });

  it("belongs to one technician: another one on the same phone sees nothing of it", async () => {
    replies.push(answer([detail(A)]));
    await sync();
    const other = createOrderCache(db, "tech-b");
    expect(await other.list()).toEqual([]);
    expect(await other.get(A)).toBeNull();
    expect(await other.syncedAt()).toBeNull();
  });
});

describe("office changes (docs/fsd.md §7: the office's data wins)", () => {
  it("are reported for the window, the description and the priority of a known order", async () => {
    replies.push(answer([detail(A), detail(B)]));
    const first = await sync();
    expect(first.officeChanges).toEqual([]);
    const moved = detail(A, {
      windowFrom: "2030-01-11T07:00:00.000Z",
      windowTo: "2030-01-11T09:00:00.000Z",
      updatedAt: "2030-01-10T09:00:00.000Z",
    });
    const described = detail(B, {
      description: "Ponesite ključ od garaže",
      priority: "urgent",
      updatedAt: "2030-01-10T09:00:00.000Z",
    });
    replies.push(answer([moved, described]));
    const second = await sync();
    expect(second.officeChanges).toEqual([
      { orderId: A, fields: ["window"], propertyName: "Kuća Kozara" },
      { orderId: B, fields: ["description", "priority"], propertyName: "Kuća Kozara" },
    ]);
    expect(await cache.officeChange(A)).toEqual(["window"]);
    await cache.dismissOfficeChange(A);
    expect(await cache.officeChange(A)).toBeNull();
    expect(await cache.officeChange(B)).toEqual(["description", "priority"]);
  });

  it("are not reported for a change that touches nothing the technician sees", async () => {
    replies.push(answer([detail(A)]));
    await sync();
    replies.push(answer([detail(A, { updatedAt: "2030-01-10T09:00:00.000Z" })]));
    expect((await sync()).officeChanges).toEqual([]);
  });
});

describe("orders the phone holds data of", () => {
  const startVisit = (id: string) =>
    store.start(id, `start-${id}`, {
      startedAt: "2030-01-10T08:00:00Z",
      latitude: null,
      longitude: null,
    });

  it("are named in the request, so the server can say which were cancelled", async () => {
    await startVisit(A);
    replies.push(answer([detail(A)]));
    await sync();
    expect(requests[0]).toBe(`/api/v1/sync?held=${A}`);
  });

  it("an order taken away is blocked as unassigned, its data kept", async () => {
    await startVisit(A);
    replies.push(answer([detail(A)]));
    await sync();
    replies.push({ ...answer([]), assigned: [] });
    const result = await sync();
    expect(result.blocked).toEqual([{ orderId: A, reason: "unassigned" }]);
    expect((await store.getVisit(A))?.blocked).toBe("unassigned");
    expect((await store.unsent(A)).pending).toBe(1);
  });

  it("a cancelled order is blocked as cancelled (only then may its data be discarded)", async () => {
    await startVisit(A);
    replies.push(answer([detail(A)]));
    await sync();
    replies.push({ ...answer([]), assigned: [], cancelled: [A] });
    const result = await sync();
    expect(result.blocked).toEqual([{ orderId: A, reason: "cancelled" }]);
    expect((await store.getVisit(A))?.blocked).toBe("cancelled");
  });

  it("an order assigned back is unblocked and its failed commands go back in the queue", async () => {
    await startVisit(A);
    await store.setBlocked(A, "unassigned");
    await store.markFailed(`start-${A}`, {
      kind: "forbidden",
      status: 403,
      code: "not_allowed",
      reason: "not_allowed",
      message: "Not allowed",
      details: null,
    });
    replies.push(answer([detail(A)]));
    const result = await sync();
    expect(result.reassigned).toEqual([A]);
    expect((await store.getVisit(A))?.blocked).toBeNull();
    expect((await store.unsent(A)).pending).toBe(1);
  });
});

describe("me", () => {
  it("is kept for the profile screen without a connection", async () => {
    const me = {
      id: "00000000-0000-4000-8000-0000000000aa",
      fullName: "Marko Tehničar",
      email: null,
      role: "technician" as const,
      tenantId: null,
      phones: { office: "+387 51 123 456" },
      phone: null,
      appLanguage: null,
      pushEnabled: true,
      officeLocation: null,
    };
    await cache.saveMe(me);
    expect(await cache.me()).toEqual(me);
    expect(await createOrderCache(db, "tech-b").me()).toBeNull();
  });

  it("a profile saved before the office phone existed reads as no number", async () => {
    await db.run("INSERT INTO sync_state (user_id, me) VALUES (?, ?)", [
      "tech-c",
      JSON.stringify({
        id: "00000000-0000-4000-8000-0000000000cc",
        fullName: "Ana",
        email: null,
        role: "technician",
        tenantId: null,
      }),
    ]);
    expect((await createOrderCache(db, "tech-c").me())?.phones).toEqual({ office: null });
  });
});
