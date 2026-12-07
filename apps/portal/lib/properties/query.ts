import { propertyStatuses, type PropertyStatus } from "@pcp/shared";

/** Property list: search text, status filter and page, from the URL (AP-20). */
export type PropertyListQuery = { q: string; status: PropertyStatus | null; page: number };

type SearchParams = Record<string, string | string[] | undefined>;

const maxSearchLength = 100;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parsePropertyListQuery(params: SearchParams): PropertyListQuery {
  const q = (first(params.q) ?? "").trim().slice(0, maxSearchLength);
  const rawStatus = first(params.status);
  const status = (propertyStatuses as readonly string[]).includes(rawStatus ?? "")
    ? (rawStatus as PropertyStatus)
    : null;
  const rawPage = first(params.page) ?? "";
  const page = /^[1-9][0-9]{0,5}$/.test(rawPage) ? Number(rawPage) : 1;
  return { q, status, page };
}

export function propertyListHref(
  query: PropertyListQuery,
  overrides: Partial<PropertyListQuery> = {},
): string {
  const { q, status, page } = { ...query, ...overrides };
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/properties?${search}` : "/properties";
}

/** A map link for the property's coordinates (AP-20: GPS for the technicians' route). */
export function mapLink(latitude: string | null, longitude: string | null): string | null {
  if (latitude === null || longitude === null) return null;
  const query = encodeURIComponent(`${latitude},${longitude}`);
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}
