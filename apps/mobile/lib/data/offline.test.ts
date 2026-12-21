import type { FieldOrderDetail, Me } from "@pcp/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { createOrderCache, type OrderCache } from "../offline/orders";
import type { SqlDb } from "../visit/sql";
import { createTestLocalDb } from "../visit/test-db";
import { createHistoryCache, type HistoryCache } from "../offline/history";
import { createOfflineRepository } from "./offline";
import type { FieldRepository } from "./work-orders";

const A = "00000000-0000-4000-8000-00000000000a";
const order: FieldOrderDetail = {
  id: A,
  type: "visit",
  status: "scheduled",
  priority: "normal",
  windowFrom: null,
  windowTo: null,
  updatedAt: "2030-01-09T10:00:00.000Z",
  description: null,
  property: {
    id: "00000000-0000-4000-8000-0000000000f1",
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
};
const me: Me = {
  id: "00000000-0000-4000-8000-0000000000aa",
  fullName: "Marko",
  email: null,
  role: "technician",
  tenantId: null,
  phones: { office: "+387 51 123 456" },
  phone: null,
  appLanguage: null,
  pushEnabled: true,
  officeLocation: null,
};

const offline = () => new ApiError("offline", null, "Network request failed");
let db: SqlDb & { close(): void };
let cache: OrderCache;
let history: HistoryCache;
let calls: string[];
let fail: ApiError | null;

const online: FieldRepository = {
  async me() {
    calls.push("me");
    if (fail) throw fail;
    return me;
  },
  async listOrders() {
    calls.push("list");
    return [];
  },
  async getOrder(id) {
    calls.push(`order ${id}`);
    if (fail) throw fail;
    return order;
  },
  async getAccess() {
    calls.push("access");
    throw offline();
  },
  async getReport() {
    calls.push("report");
    throw offline();
  },
  async getHistory(id) {
    calls.push(`history ${id}`);
    if (fail) throw fail;
    return { visits: [] };
  },
};

beforeEach(async () => {
  db = await createTestLocalDb();
  cache = createOrderCache(db, "tech-a");
  history = createHistoryCache(db, "tech-a");
  calls = [];
  fail = null;
});
afterEach(() => db.close());

describe("offline repository (FA-04)", () => {
  it("lists the orders from the phone's copy, never from the network", async () => {
    await cache.put(order);
    await cache.setCursor("2030-01-10T08:00:00.000Z");
    const repo = createOfflineRepository({ online, cache, history });
    expect((await repo.listOrders()).map((o) => o.id)).toEqual([A]);
    expect(await repo.cachedOrders()).toMatchObject({ syncedAt: "2030-01-10T08:00:00.000Z" });
    expect(calls).toEqual([]);
  });

  it("opens an order from the copy, and asks the server only for one it does not have", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    expect(await repo.getOrder(A)).toEqual(order);
    expect(calls).toEqual([`order ${A}`]);
    fail = offline();
    expect(await repo.getOrder(A)).toEqual(order);
    expect(calls).toEqual([`order ${A}`]);
  });

  it("keeps the profile for when there is no connection, but not other failures", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    expect(await repo.me()).toEqual(me);
    fail = offline();
    expect(await repo.me()).toEqual(me);
    fail = new ApiError("unauthorized", 401, "Not signed in");
    await expect(repo.me()).rejects.toMatchObject({ kind: "unauthorized" });
  });

  it("access details and the server's report are never answered from the phone", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    await expect(repo.getAccess(A)).rejects.toMatchObject({ kind: "offline" });
    await expect(repo.getReport(A)).rejects.toMatchObject({ kind: "offline" });
  });

  it("the office phone and a kept history come from the phone's copy", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    expect(await repo.officePhone()).toBeNull();
    await cache.saveMe(me);
    await history.put(A, { visits: [] });
    fail = offline();
    expect(await repo.officePhone()).toBe("+387 51 123 456");
    expect((await repo.history(A, "scheduled"))?.visits).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("an open order without a copy: the history is fetched at once and kept", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    expect((await repo.history(A, "in_progress"))?.visits).toEqual([]);
    expect(calls).toEqual([`history ${A}`]);
    expect(await history.get(A)).not.toBeNull();
    expect(await repo.history(A, "in_progress")).not.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("without a connection: no copy yet (null), never an error", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    fail = offline();
    expect(await repo.history(A, "scheduled")).toBeNull();
  });

  it("a closed order has no history (the server shows it for open orders only)", async () => {
    const repo = createOfflineRepository({ online, cache, history });
    await history.put(A, { visits: [] });
    expect(await repo.history(A, "completed")).toBeNull();
    expect(calls).toEqual([]);
  });
});
