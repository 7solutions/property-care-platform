import { describe, expect, it } from "vitest";
import {
  dayRoute,
  defaultMapStyleUrl,
  distanceKm,
  geoPointSchema,
  mapAttribution,
  routeNavigationUrl,
  type RouteOrder,
} from "./route";

// Gradiška and places around it (approximate, for distances only).
const office = { latitude: 45.1449, longitude: 17.2545 };
const nearOffice = { latitude: 45.15, longitude: 17.26 }; // ~0.7 km
const banjaLuka = { latitude: 44.7722, longitude: 17.191 }; // ~41 km south
const laktasi = { latitude: 44.9083, longitude: 17.3017 }; // ~27 km south
const bosanskaDubica = { latitude: 45.1767, longitude: 16.8094 }; // ~35 km west

let next = 0;
function order(
  name: string,
  place: { latitude: number; longitude: number } | null,
  windowFrom: string | null = "2026-12-22T07:00:00.000Z",
  status: RouteOrder["status"] = "scheduled",
): RouteOrder & { name: string } {
  next += 1;
  return {
    id: `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`,
    name,
    status,
    windowFrom,
    property: { latitude: place?.latitude ?? null, longitude: place?.longitude ?? null },
  };
}

const names = (route: { order: { name: string } }[]) => route.map((stop) => stop.order.name);

describe("distanceKm", () => {
  it("is the great-circle distance in kilometres", () => {
    expect(distanceKm(office, office)).toBe(0);
    expect(distanceKm(office, banjaLuka)).toBeCloseTo(41.6, 0);
    expect(distanceKm(office, banjaLuka)).toBeCloseTo(distanceKm(banjaLuka, office), 10);
  });
});

describe("dayRoute", () => {
  it("visits the nearest place next, starting at the office", () => {
    const route = dayRoute(
      [
        order("Banja Luka", banjaLuka),
        order("Dubica", bosanskaDubica),
        order("Near", nearOffice),
        order("Laktaši", laktasi),
      ],
      office,
    );
    expect(names(route)).toEqual(["Near", "Laktaši", "Banja Luka", "Dubica"]);
    expect(route.map((stop) => stop.position)).toEqual([1, 2, 3, 4]);
    expect(route[0]!.distanceKm).toBeCloseTo(distanceKm(office, nearOffice), 6);
    expect(route[1]!.distanceKm).toBeCloseTo(distanceKm(nearOffice, laktasi), 6);
  });

  it("keeps the planned times: an earlier window comes first, however far", () => {
    const route = dayRoute(
      [
        order("Near at 10", nearOffice, "2026-12-22T09:00:00.000Z"),
        order("Banja Luka at 8", banjaLuka, "2026-12-22T07:00:00.000Z"),
        order("Laktaši at 10", laktasi, "2026-12-22T09:00:00.000Z"),
      ],
      office,
    );
    // From Banja Luka, Laktaši (~18 km) is nearer than the office's neighbour (~41 km).
    expect(names(route)).toEqual(["Banja Luka at 8", "Laktaši at 10", "Near at 10"]);
  });

  it("puts places without GPS last in their time group, unmeasured", () => {
    const route = dayRoute(
      [
        order("No GPS at 8", null, "2026-12-22T07:00:00.000Z"),
        order("Laktaši at 8", laktasi, "2026-12-22T07:00:00.000Z"),
        order("Near at 10", nearOffice, "2026-12-22T09:00:00.000Z"),
      ],
      office,
    );
    expect(names(route)).toEqual(["Laktaši at 8", "No GPS at 8", "Near at 10"]);
    expect(route[1]!.distanceKm).toBeNull();
    // The next measured stop counts from the last place with GPS (Laktaši).
    expect(route[2]!.distanceKm).toBeCloseTo(distanceKm(laktasi, nearOffice), 6);
  });

  it("does not depend on the status, so the numbers stay put during the day", () => {
    const planned = [order("A", banjaLuka), order("B", nearOffice), order("C", laktasi)];
    const before = dayRoute(planned, office).map((stop) => [stop.order.id, stop.position]);
    const during = dayRoute(
      planned.map(
        (o, i) =>
          ({
            ...o,
            status: i === 1 ? "completed" : i === 0 ? "in_progress" : o.status,
          }) as typeof o,
      ),
      office,
    ).map((stop) => [stop.order.id, stop.position]);
    expect(during).toEqual(before);
  });

  it("does not depend on the order it is given (ties broken by id)", () => {
    const a = order("A", nearOffice);
    const b = order("B", nearOffice);
    const c = order("C", null);
    const d = order("D", null);
    expect(names(dayRoute([d, b, c, a], office))).toEqual(["A", "B", "C", "D"]);
    expect(names(dayRoute([a, c, b, d], office))).toEqual(["A", "B", "C", "D"]);
  });

  it("without an office starts at the first place of the earliest group, by id", () => {
    const route = dayRoute([order("Far", banjaLuka), order("Near", nearOffice)], null);
    expect(route[0]!.distanceKm).toBeNull();
    expect(route).toHaveLength(2);
    expect(route[1]!.distanceKm).toBeCloseTo(
      distanceKm(route[0]!.order.property as never, route[1]!.order.property as never),
      6,
    );
  });

  it("puts orders without a window last", () => {
    const route = dayRoute(
      [order("No window", nearOffice, null), order("At 8", banjaLuka)],
      office,
    );
    expect(names(route)).toEqual(["At 8", "No window"]);
  });

  it("is empty for no orders", () => {
    expect(dayRoute([], office)).toEqual([]);
  });
});

describe("routeNavigationUrl", () => {
  it("opens Google Maps directions from where the phone is, through the stops in order", () => {
    const url = routeNavigationUrl([nearOffice, laktasi, banjaLuka]);
    const parsed = new URL(url!);
    expect(parsed.origin + parsed.pathname).toBe("https://www.google.com/maps/dir/");
    expect(parsed.searchParams.get("api")).toBe("1");
    expect(parsed.searchParams.has("origin")).toBe(false);
    expect(parsed.searchParams.get("destination")).toBe("44.7722,17.191");
    expect(parsed.searchParams.get("waypoints")).toBe("45.15,17.26|44.9083,17.3017");
    expect(parsed.searchParams.get("travelmode")).toBe("driving");
  });

  it("takes one stop as the destination without waypoints", () => {
    const parsed = new URL(routeNavigationUrl([laktasi])!);
    expect(parsed.searchParams.get("destination")).toBe("44.9083,17.3017");
    expect(parsed.searchParams.has("waypoints")).toBe(false);
  });

  it("takes at most ten stops (nine waypoints, Google's limit)", () => {
    const stops = Array.from({ length: 14 }, (_, i) => ({ latitude: 45 + i / 100, longitude: 17 }));
    const parsed = new URL(routeNavigationUrl(stops)!);
    expect(parsed.searchParams.get("waypoints")!.split("|")).toHaveLength(9);
    expect(parsed.searchParams.get("destination")).toBe("45.09,17");
  });

  it("is null without stops", () => {
    expect(routeNavigationUrl([])).toBeNull();
  });
});

describe("geoPointSchema", () => {
  it("takes valid coordinates rounded to six decimals", () => {
    expect(geoPointSchema.parse({ latitude: 45.14491234, longitude: 17.2545 })).toEqual({
      latitude: 45.144912,
      longitude: 17.2545,
    });
  });

  it("refuses coordinates out of range", () => {
    for (const point of [
      { latitude: 91, longitude: 0 },
      { latitude: 0, longitude: -181 },
      { latitude: Number.NaN, longitude: 0 },
    ]) {
      expect(geoPointSchema.safeParse(point).success).toBe(false);
    }
  });
});

describe("the map's style and attribution", () => {
  it("defaults to OpenFreeMap's Liberty style (no key)", () => {
    expect(defaultMapStyleUrl).toBe("https://tiles.openfreemap.org/styles/liberty");
  });

  it("names OpenFreeMap, OpenMapTiles and OpenStreetMap for an OpenFreeMap style, with links", () => {
    for (const url of [
      defaultMapStyleUrl,
      "https://tiles.openfreemap.org/styles/bright",
      "https://TILES.openfreemap.org/styles/positron?x=1",
    ]) {
      expect(mapAttribution(url)).toEqual([
        { label: "OpenFreeMap", url: "https://openfreemap.org" },
        { label: "© OpenMapTiles", url: "https://www.openmaptiles.org/" },
        { label: "Data from OpenStreetMap", url: "https://www.openstreetmap.org/copyright" },
      ]);
    }
  });

  it("is null for any other provider: the style's own attribution is shown instead", () => {
    for (const url of [
      "https://maps.example.com/styles/liberty",
      "https://tiles.openfreemap.org.example.com/styles/liberty",
      "http://localhost:8080/styles/liberty",
      "not a url",
    ]) {
      expect(mapAttribution(url)).toBeNull();
    }
  });
});
