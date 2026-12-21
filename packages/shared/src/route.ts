import { z } from "zod";

// The suggested visiting order of a technician's day (FA-02, AP-42; decided 2026-12-21). The
// same function runs in the field app (on the phone, offline) and in the portal, so both show
// the same numbers. It is a suggestion, never stored: the dispatcher plans with the time windows.
//
// - The route of a day holds the orders whose window starts that day, whatever their status, so
//   a number stays put while the day goes on (starting or finishing an order moves nothing).
// - Planned times come first: the orders are grouped by the start of their window, earliest
//   first (no window last). Within a group the next stop is the nearest one to the last place
//   with GPS (straight-line distance), starting at the office.
// - A place without GPS cannot be measured: it goes last in its group, without a distance.
// - Equal choices are broken by order id, so the result does not depend on the input order.
// Real road routing (route optimization) is a later "S" requirement (docs/fsd.md §13).

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** A point on the map; six decimals (~10 cm), as the property's GPS. */
export const geoPointSchema = z.object({
  latitude: z.number().finite().min(-90).max(90).transform(round6),
  longitude: z.number().finite().min(-180).max(180).transform(round6),
});
export type GeoPoint = z.infer<typeof geoPointSchema>;

const earthRadiusKm = 6371.0088;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle (haversine) distance between two points, in kilometres. */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** What the route needs of an order (a field order summary or a portal schedule row). */
export type RouteOrder = {
  id: string;
  status: string;
  windowFrom: string | null;
  property: { latitude: number | null; longitude: number | null };
};

export type RouteStop<T> = {
  order: T;
  /** 1, 2, 3… in the suggested order. */
  position: number;
  /** From the previous place with GPS (the office for the first); null without GPS on either. */
  distanceKm: number | null;
};

const placeOf = (order: RouteOrder): GeoPoint | null =>
  order.property.latitude !== null && order.property.longitude !== null
    ? { latitude: order.property.latitude, longitude: order.property.longitude }
    : null;

const byId = (a: RouteOrder, b: RouteOrder) => a.id.localeCompare(b.id);

/** The suggested order of one day's orders, from the office (or, without one, the first place). */
export function dayRoute<T extends RouteOrder>(
  orders: readonly T[],
  office: GeoPoint | null,
): RouteStop<T>[] {
  const groups = new Map<string, T[]>();
  for (const order of orders) {
    const key = order.windowFrom === null ? "￿" : new Date(order.windowFrom).toISOString();
    groups.set(key, [...(groups.get(key) ?? []), order]);
  }
  const route: RouteStop<T>[] = [];
  let here = office;
  for (const key of [...groups.keys()].sort()) {
    const group = [...groups.get(key)!].sort(byId);
    const located = group.filter((order) => placeOf(order) !== null);
    while (located.length > 0) {
      let best = 0;
      if (here) {
        let bestDistance = Infinity;
        located.forEach((order, index) => {
          const distance = distanceKm(here!, placeOf(order)!);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = index;
          }
        });
      }
      const [order] = located.splice(best, 1);
      const place = placeOf(order!)!;
      route.push({
        order: order!,
        position: route.length + 1,
        distanceKm: here ? distanceKm(here, place) : null,
      });
      here = place;
    }
    for (const order of group.filter((order) => placeOf(order) === null)) {
      route.push({ order, position: route.length + 1, distanceKm: null });
    }
  }
  return route;
}

/** Google Maps takes at most nine waypoints in a directions link, plus the destination. */
export const maxRouteStops = 10;

const point = (place: GeoPoint) => `${place.latitude},${place.longitude}`;

/**
 * "Ruta dana": a Google Maps directions link through the stops in order (the first ten), from
 * where the phone is (no origin). It opens the Maps app on Android. Null without stops.
 */
export function routeNavigationUrl(stops: readonly GeoPoint[]): string | null {
  const taken = stops.slice(0, maxRouteStops);
  if (taken.length === 0) return null;
  const destination = taken[taken.length - 1]!;
  const params = new URLSearchParams({ api: "1", destination: point(destination) });
  if (taken.length > 1) params.set("waypoints", taken.slice(0, -1).map(point).join("|"));
  params.set("travelmode", "driving");
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * The map's style when none is configured: OpenFreeMap's Liberty style (OpenStreetMap data,
 * OpenMapTiles schema), with no key or usage limit (decided 2026-12-21, docs/decisions.md). The
 * field app (EXPO_PUBLIC_MAP_STYLE_URL) and the portal can point to another style, such as a
 * self-hosted OpenFreeMap or a paid provider, without a code change.
 */
export const defaultMapStyleUrl = "https://tiles.openfreemap.org/styles/liberty";

export type MapAttributionLink = { label: string; url: string };

/**
 * The visible credit OpenFreeMap asks for (openfreemap.org/quick_start): "OpenFreeMap ©
 * OpenMapTiles Data from OpenStreetMap", with links; the OpenMapTiles and OpenStreetMap parts
 * are required by their licences. Null for a style from anyone else: then the map shows the
 * attribution the style's sources carry (MapLibre's own), which stays right for any provider.
 */
export function mapAttribution(styleUrl: string): MapAttributionLink[] | null {
  // The host, without URL (React Native's is not complete everywhere).
  const host = /^https?:\/\/([^/?#:]+)/i.exec(styleUrl.trim())?.[1]?.toLowerCase();
  if (host !== "tiles.openfreemap.org") return null;
  return [
    { label: "OpenFreeMap", url: "https://openfreemap.org" },
    { label: "© OpenMapTiles", url: "https://www.openmaptiles.org/" },
    { label: "Data from OpenStreetMap", url: "https://www.openstreetmap.org/copyright" },
  ];
}
