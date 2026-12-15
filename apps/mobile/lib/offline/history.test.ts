import type { FieldHistory, FieldOrderDetail } from "@pcp/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, type ApiClient } from "../api/client";
import type { SqlDb } from "../visit/sql";
import { createTestLocalDb } from "../visit/test-db";
import {
  createHistoryCache,
  historyFetchesPerSync,
  historyMaxAgeMs,
  refreshHistories,
  type HistoryCache,
} from "./history";
import { createMeRefresher, meRefreshMs } from "./me";
import { createOrderCache, type OrderCache } from "./orders";

// Field app PR 4: the property's last published visits (findings and meter readings, no prices,
// notes or names) are kept on the phone with the order, so they open without a connection.

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const past = "00000000-0000-4000-8000-0000000000e1";
const meter = "00000000-0000-4000-8000-0000000000e2";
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

const visits: FieldHistory = {
  visits: [
    {
      id: past,
      type: "visit",
      completedAt: "2029-12-10T09:00:00.000Z",
      findings: [
        {
          itemLabel: "Vlaga",
          roomName: "Podrum",
          result: "issue",
          note: "Mrlja na zidu",
          urgency: "high",
          resolvedOnSite: false,
        },
      ],
      readings: [
        {
          meterId: meter,
          label: "Struja",
          meterType: "electricity",
          unit: "kWh",
          value: 1234.5,
          readAt: "2029-12-10T08:30:00.000Z",
          warning: null,
        },
      ],
    },
  ],
};

let db: SqlDb & { close(): void };
let cache: OrderCache;
let history: HistoryCache;
let clock: number;
let requests: string[];
let replies: Map<string, FieldHistory | ApiError>;
const now = () => new Date(clock);

const api: ApiClient = {
  async get(path, schema) {
    requests.push(path);
    const id = /work-orders\/([^/]+)\/history$/.exec(path)?.[1];
    const reply = id ? replies.get(id) : undefined;
    if (reply instanceof ApiError) throw reply;
    if (!reply) throw new ApiError("notFound", 404, "Not found");
    return schema.parse(reply);
  },
  async send() {
    throw new Error("no writes here");
  },
};

beforeEach(async () => {
  db = await createTestLocalDb();
  clock = Date.parse("2030-01-10T06:00:00Z");
  cache = createOrderCache(db, "tech-a", now);
  history = createHistoryCache(db, "tech-a", now);
  requests = [];
  replies = new Map();
});
afterEach(() => db.close());

const refresh = () => refreshHistories({ api, cache, history, now });

describe("the last visits of an open order's property", () => {
  it("are fetched once for each open order and kept on the phone", async () => {
    await cache.put(detail(A));
    await cache.put(detail(B, { status: "in_progress" }));
    replies.set(A, visits);
    replies.set(B, { visits: [] });
    await refresh();
    expect(requests.sort()).toEqual([
      `/api/v1/work-orders/${A}/history`,
      `/api/v1/work-orders/${B}/history`,
    ]);
    expect(await history.get(A)).toEqual({
      visits: visits.visits,
      fetchedAt: "2030-01-10T06:00:00.000Z",
    });
    expect((await history.get(B))?.visits).toEqual([]);
    // Fresh: the next sync asks for nothing.
    requests = [];
    await refresh();
    expect(requests).toEqual([]);
  });

  it(`are fetched again after ${historyMaxAgeMs / 3_600_000} hours; a failed fetch keeps the old copy`, async () => {
    await cache.put(detail(A));
    replies.set(A, visits);
    await refresh();
    clock += historyMaxAgeMs + 1;
    replies.set(A, new ApiError("offline", null, "Network request failed"));
    await refresh();
    expect(requests).toHaveLength(2);
    expect((await history.get(A))?.visits).toEqual(visits.visits);
    replies.set(A, { visits: [] });
    await refresh();
    expect((await history.get(A))?.visits).toEqual([]);
  });

  it("no connection: stops at the first failure, nothing else is asked", async () => {
    await cache.put(detail(A));
    await cache.put(detail(B));
    replies.set(A, new ApiError("offline", null, "Network request failed"));
    replies.set(B, new ApiError("offline", null, "Network request failed"));
    await refresh();
    expect(requests).toHaveLength(1);
  });

  it("an order the server no longer shows the history of loses its copy", async () => {
    await cache.put(detail(A));
    replies.set(A, visits);
    await refresh();
    clock += historyMaxAgeMs + 1;
    replies.set(A, new ApiError("notFound", 404, "Work order not found"));
    await refresh();
    expect(await history.get(A)).toBeNull();
  });

  it("goes with the order: completed, removed or another technician's", async () => {
    await cache.put(detail(A));
    await cache.put(detail(B));
    replies.set(A, visits);
    replies.set(B, visits);
    await refresh();
    await cache.put(detail(A, { status: "completed", updatedAt: "2030-01-10T09:00:00.000Z" }));
    await cache.remove([B]);
    expect(await history.get(B)).toBeNull();
    await refresh();
    expect(await history.get(A)).toBeNull();
    expect(await createHistoryCache(db, "tech-b", now).get(A)).toBeNull();
  });

  it(`at most ${historyFetchesPerSync} per sync, the earliest visits first`, async () => {
    const ids = Array.from(
      { length: historyFetchesPerSync + 2 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    for (const [index, id] of ids.entries()) {
      await cache.put(
        detail(id, {
          windowFrom: new Date(
            Date.parse("2030-01-20T07:00:00Z") - index * 3_600_000,
          ).toISOString(),
        }),
      );
      replies.set(id, { visits: [] });
    }
    await refresh();
    expect(requests).toHaveLength(historyFetchesPerSync);
    expect(requests[0]).toBe(`/api/v1/work-orders/${ids.at(-1)}/history`);
    await refresh();
    expect(requests).toHaveLength(ids.length);
  });

  it("a history that does not match the schema is not kept", async () => {
    await cache.put(detail(C));
    replies.set(C, { visits: [{ ...visits.visits[0]!, type: "party" }] } as never);
    await refresh();
    expect(await history.get(C)).toBeNull();
  });
});

describe("the profile with the office phone", () => {
  it(`is fetched again at most every ${meRefreshMs / 60_000} minutes; failures are tried next time`, async () => {
    let calls = 0;
    let fail = false;
    const saved: unknown[] = [];
    const refreshMe = createMeRefresher({
      fetchMe: async () => {
        calls++;
        if (fail) throw new ApiError("offline", null, "Network request failed");
        return { office: "+387 51 123 456" } as never;
      },
      save: async (me) => void saved.push(me),
      now,
    });
    await refreshMe();
    await refreshMe();
    expect(calls).toBe(1);
    clock += meRefreshMs;
    fail = true;
    await refreshMe();
    fail = false;
    await refreshMe();
    expect(calls).toBe(3);
    expect(saved).toHaveLength(2);
  });
});
