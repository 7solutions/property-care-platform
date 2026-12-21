import { describe, expect, it } from "vitest";
import type { ApiClient } from "../api/client";
import { createOnlineRepository } from "./work-orders";

function recordingApi(response: unknown) {
  const paths: string[] = [];
  const api: ApiClient = {
    get: async (path, schema) => {
      paths.push(path);
      return schema.parse(response);
    },
    send: async () => {
      throw new Error("the repository only reads");
    },
  };
  return { api, paths };
}

const order = {
  id: "7b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  type: "visit",
  status: "scheduled",
  priority: "normal",
  windowFrom: "2026-12-09T08:00:00Z",
  windowTo: "2026-12-09T10:00:00Z",
  property: {
    id: "1b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
    name: "Kuća Petrović",
    street: "Vidovdanska 1",
    city: "Gradiška",
    latitude: 45.1449,
    longitude: 17.2545,
  },
  updatedAt: "2026-12-08T12:00:00Z",
};

describe("online repository", () => {
  it("lists orders, with the range as query", async () => {
    const { api, paths } = recordingApi({ orders: [order] });
    const repo = createOnlineRepository(api);
    expect(await repo.listOrders()).toEqual([order]);
    await repo.listOrders({ from: "2026-12-09", to: "2026-12-16" });
    expect(paths).toEqual([
      "/api/v1/work-orders",
      "/api/v1/work-orders?from=2026-12-09&to=2026-12-16",
    ]);
  });

  it("reads access details from their own endpoint", async () => {
    const access = {
      keyLocation: "Kod komšije",
      doorCode: "1234",
      alarmCode: null,
      neighbourName: "Marko",
      neighbourPhone: "+387 65 000 000",
      notes: null,
    };
    const { api, paths } = recordingApi(access);
    expect(await createOnlineRepository(api).getAccess(order.id)).toEqual(access);
    expect(paths).toEqual([`/api/v1/work-orders/${order.id}/access`]);
  });

  it("reads a visit in progress from the report endpoint (to resume it on this phone)", async () => {
    const report = {
      workOrder: { status: "in_progress", startedAt: "2026-12-09T08:05:00Z", extra: 1 },
      answers: [],
      readings: [],
      photos: [],
      findings: [],
    };
    const { api, paths } = recordingApi(report);
    expect(await createOnlineRepository(api).getReport(order.id)).toEqual({
      workOrder: { status: "in_progress", startedAt: "2026-12-09T08:05:00Z" },
      answers: [],
      readings: [],
      photos: [],
    });
    expect(paths).toEqual([`/api/v1/work-orders/${order.id}/report`]);
  });

  it("escapes the id in the path", async () => {
    const { api, paths } = recordingApi({});
    await createOnlineRepository(api)
      .getOrder("a/b")
      .catch(() => undefined);
    expect(paths).toEqual(["/api/v1/work-orders/a%2Fb"]);
  });
});
