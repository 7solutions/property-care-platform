import type { FieldOrderSummary } from "@pcp/shared";
import { describe, expect, it } from "vitest";
import {
  formatDistance,
  mapMode,
  mapStyleUrl,
  remainingStops,
  routeBounds,
  routeFeatures,
  todayRoute,
} from "./route";

const office = { latitude: 45.1449, longitude: 17.2545 };
const near = { latitude: 45.15, longitude: 17.26 };
const far = { latitude: 44.7722, longitude: 17.191 };

let n = 0;
function order(
  place: { latitude: number; longitude: number } | null,
  windowFrom: string | null,
  status: FieldOrderSummary["status"] = "scheduled",
): FieldOrderSummary {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return {
    id,
    type: "visit",
    status,
    priority: "normal",
    windowFrom,
    windowTo: null,
    property: {
      id,
      name: `P${n}`,
      street: "S",
      city: "C",
      latitude: place?.latitude ?? null,
      longitude: place?.longitude ?? null,
    },
    updatedAt: "2026-12-20T10:00:00.000Z",
  };
}

// 2026-12-22 in Sarajevo (UTC+1): 07:00 UTC is 08:00 local.
const today = "2026-12-22";

describe("todayRoute", () => {
  it("takes the orders of today (local day), whatever their status, in the suggested order", () => {
    const farToday = order(far, "2026-12-22T07:00:00.000Z");
    const nearToday = order(near, "2026-12-22T07:00:00.000Z", "completed");
    const started = order(null, "2026-12-22T07:00:00.000Z", "in_progress");
    const tomorrow = order(near, "2026-12-23T07:00:00.000Z");
    // 23:30 UTC on the 21st is 00:30 on the 22nd in Sarajevo: today.
    const earlyToday = order(far, "2026-12-21T23:30:00.000Z");
    const yesterday = order(near, "2026-12-21T07:00:00.000Z");
    const noWindow = order(near, null);
    const route = todayRoute(
      [farToday, nearToday, started, tomorrow, earlyToday, yesterday, noWindow],
      today,
      office,
    );
    // 00:30 first; then the 08:00 group from there (Banja Luka): the same place, then the far
    // one back near the office, then the one without GPS.
    expect(route.map((stop) => stop.order.id)).toEqual([
      earlyToday.id,
      farToday.id,
      nearToday.id,
      started.id,
    ]);
    expect(route.map((stop) => stop.position)).toEqual([1, 2, 3, 4]);
  });
});

describe("remainingStops (Ruta dana)", () => {
  it("is the places still to visit, in order: not completed, with GPS", () => {
    const route = todayRoute(
      [
        order(near, "2026-12-22T07:00:00.000Z", "completed"),
        order(far, "2026-12-22T08:00:00.000Z", "in_progress"),
        order(null, "2026-12-22T09:00:00.000Z"),
        order(office, "2026-12-22T10:00:00.000Z"),
        order(near, "2026-12-22T11:00:00.000Z", "cancelled"),
      ],
      today,
      office,
    );
    expect(remainingStops(route)).toEqual([far, office]);
  });
});

describe("routeFeatures", () => {
  it("one numbered point per order with GPS, done or not, and the office", () => {
    const done = order(near, "2026-12-22T07:00:00.000Z", "completed");
    const open = order(far, "2026-12-22T08:00:00.000Z");
    const route = todayRoute([done, open, order(null, "2026-12-22T09:00:00.000Z")], today, office);
    expect(routeFeatures(route, office)).toEqual({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: done.id,
          geometry: { type: "Point", coordinates: [near.longitude, near.latitude] },
          properties: { kind: "order", orderId: done.id, label: "1", done: true },
        },
        {
          type: "Feature",
          id: open.id,
          geometry: { type: "Point", coordinates: [far.longitude, far.latitude] },
          properties: { kind: "order", orderId: open.id, label: "2", done: false },
        },
        {
          type: "Feature",
          id: "office",
          geometry: { type: "Point", coordinates: [office.longitude, office.latitude] },
          properties: { kind: "office", orderId: null, label: "", done: false },
        },
      ],
    });
  });

  it("without an office, only the orders", () => {
    const route = todayRoute([order(near, "2026-12-22T07:00:00.000Z")], today, null);
    expect(routeFeatures(route, null).features).toHaveLength(1);
  });
});

describe("routeBounds", () => {
  it("covers the orders and the office", () => {
    const route = todayRoute(
      [order(near, "2026-12-22T07:00:00.000Z"), order(far, "2026-12-22T08:00:00.000Z")],
      today,
      office,
    );
    expect(routeBounds(route, office)).toEqual([17.191, 44.7722, 17.26, 45.15]);
  });

  it("is null with nothing to show", () => {
    expect(routeBounds([], null)).toBeNull();
    expect(
      routeBounds(todayRoute([order(null, "2026-12-22T07:00:00.000Z")], today, null), null),
    ).toBeNull();
  });
});

describe("mapMode", () => {
  it("shows the map only with a key, a connection and a style that loaded", () => {
    expect(mapMode({ key: "k", online: true, failed: false })).toBe("map");
    expect(mapMode({ key: "k", online: null, failed: false })).toBe("map");
    expect(mapMode({ key: null, online: true, failed: false })).toBe("noKey");
    expect(mapMode({ key: "k", online: false, failed: false })).toBe("offline");
    expect(mapMode({ key: "k", online: true, failed: true })).toBe("failed");
  });
});

describe("mapStyleUrl", () => {
  it("is MapTiler's Streets style with the key", () => {
    expect(mapStyleUrl("ab c")).toBe(
      "https://api.maptiler.com/maps/streets-v4/style.json?key=ab%20c",
    );
  });
});

describe("formatDistance", () => {
  it("kilometres with one decimal, metres below one kilometre, by locale", () => {
    expect(formatDistance(3.44, "bs")).toBe("3,4 km");
    expect(formatDistance(3.44, "en")).toBe("3.4 km");
    expect(formatDistance(0.73, "de")).toBe("730 m");
    expect(formatDistance(0.004, "bs")).toBe("0 m");
    expect(formatDistance(41.62, "bs")).toBe("42 km");
  });
});
