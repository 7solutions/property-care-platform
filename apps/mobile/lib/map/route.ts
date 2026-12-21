import {
  PROPERTY_TIME_ZONE,
  dayRoute,
  utcToLocal,
  type FieldOrderSummary,
  type GeoPoint,
  type RouteStop,
} from "@pcp/shared";
import type { Feature, FeatureCollection, Point } from "geojson";
import type { Locale } from "../i18n";

// The technician's day on the map and in the list (FA-02, decided 2026-12-21): the suggested
// order of today's orders from the office (@pcp/shared dayRoute, the same as the portal's), the
// map's points, and when the map is shown at all. Without a connection, a MapTiler key or a style
// that loads, the app shows the ordered list instead, never an empty screen.

export type TodayStop = RouteStop<FieldOrderSummary>;

/** Today's orders (their window starts today in Sarajevo), whatever their status, in order. */
export function todayRoute(
  orders: readonly FieldOrderSummary[],
  today: string,
  office: GeoPoint | null,
  timeZone: string = PROPERTY_TIME_ZONE,
): TodayStop[] {
  return dayRoute(
    orders.filter(
      (order) => order.windowFrom !== null && utcToLocal(order.windowFrom, timeZone).date === today,
    ),
    office,
  );
}

const placeOf = (order: FieldOrderSummary): GeoPoint | null =>
  order.property.latitude !== null && order.property.longitude !== null
    ? { latitude: order.property.latitude, longitude: order.property.longitude }
    : null;

const isOpen = (order: FieldOrderSummary) =>
  order.status === "scheduled" || order.status === "in_progress";

/** "Ruta dana": the places still to visit (scheduled or in progress, with GPS), in order. */
export function remainingStops(route: readonly TodayStop[]): GeoPoint[] {
  return route.flatMap((stop) => {
    const place = placeOf(stop.order);
    return place && isOpen(stop.order) ? [place] : [];
  });
}

export type RouteFeatureProperties = {
  kind: "order" | "office";
  orderId: string | null;
  /** The number on the marker; empty for the office. */
  label: string;
  /** Completed (or no longer open): drawn muted. */
  done: boolean;
};

/** The map's points: one numbered marker per order with GPS, and the office. */
export function routeFeatures(
  route: readonly TodayStop[],
  office: GeoPoint | null,
): FeatureCollection<Point, RouteFeatureProperties> {
  const features: Feature<Point, RouteFeatureProperties>[] = route.flatMap((stop) => {
    const place = placeOf(stop.order);
    if (!place) return [];
    return [
      {
        type: "Feature" as const,
        id: stop.order.id,
        geometry: { type: "Point" as const, coordinates: [place.longitude, place.latitude] },
        properties: {
          kind: "order" as const,
          orderId: stop.order.id,
          label: String(stop.position),
          done: !isOpen(stop.order),
        },
      },
    ];
  });
  if (office) {
    features.push({
      type: "Feature",
      id: "office",
      geometry: { type: "Point", coordinates: [office.longitude, office.latitude] },
      properties: { kind: "office", orderId: null, label: "", done: false },
    });
  }
  return { type: "FeatureCollection", features };
}

/** [west, south, east, north] around the orders and the office; null when nothing has GPS. */
export function routeBounds(
  route: readonly TodayStop[],
  office: GeoPoint | null,
): [number, number, number, number] | null {
  const places = [
    ...route.flatMap((stop) => {
      const place = placeOf(stop.order);
      return place ? [place] : [];
    }),
    ...(office ? [office] : []),
  ];
  if (places.length === 0) return null;
  const longitudes = places.map((place) => place.longitude);
  const latitudes = places.map((place) => place.latitude);
  return [
    Math.min(...longitudes),
    Math.min(...latitudes),
    Math.max(...longitudes),
    Math.max(...latitudes),
  ];
}

export type MapMode = "map" | "noKey" | "offline" | "failed";

/**
 * Whether the map can be shown: a MapTiler key, a connection (null: not known yet, try), and a
 * style that loaded. Anything else shows the ordered list with the reason.
 */
export function mapMode(state: {
  key: string | null;
  online: boolean | null;
  failed: boolean;
}): MapMode {
  if (!state.key) return "noKey";
  if (state.online === false) return "offline";
  if (state.failed) return "failed";
  return "map";
}

/** MapTiler's Streets style (OpenStreetMap data), the same as the portal's. */
export function mapStyleUrl(key: string): string {
  return `https://api.maptiler.com/maps/streets-v4/style.json?key=${encodeURIComponent(key)}`;
}

/**
 * The User-Agent the app sends to MapTiler: its key is restricted to requests whose User-Agent
 * contains the Android package name (MapTiler > Account > Keys, "Allowed User-Agent header").
 */
export const mapTilerUserAgent = "PropertyCareField/1 (com.sevensolutions.pcp.field)";
/** Which requests get that User-Agent (MapLibre's request transform, a regex). */
export const mapTilerRequestMatch = "^https://api\\.maptiler\\.com/";

const intlLocale: Record<Locale, string> = { bs: "bs-Latn-BA", de: "de-DE", en: "en-GB" };

/** "3,4 km", "730 m" or "42 km": straight-line distance from the previous stop. */
export function formatDistance(km: number, locale: Locale): string {
  if (km < 1) {
    return `${new Intl.NumberFormat(intlLocale[locale]).format(Math.round(km * 100) * 10)} m`;
  }
  const digits = km < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(intlLocale[locale], {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(km)} km`;
}
