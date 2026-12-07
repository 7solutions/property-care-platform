import { customerStatuses, type CustomerStatus } from "@pcp/shared";

/** Customer list: search text, status filter and page, from the URL (AP-10, AP-11). */
export type CustomerListQuery = { q: string; status: CustomerStatus | null; page: number };

type SearchParams = Record<string, string | string[] | undefined>;

export const pageSize = 25;
const maxSearchLength = 100;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseCustomerListQuery(params: SearchParams): CustomerListQuery {
  const q = (first(params.q) ?? "").trim().slice(0, maxSearchLength);
  const rawStatus = first(params.status);
  const status = (customerStatuses as readonly string[]).includes(rawStatus ?? "")
    ? (rawStatus as CustomerStatus)
    : null;
  const rawPage = first(params.page) ?? "";
  const page = /^[1-9][0-9]{0,5}$/.test(rawPage) ? Number(rawPage) : 1;
  return { q, status, page };
}

/**
 * ILIKE pattern that finds the text anywhere. Characters the user types are matched
 * literally: % and _ are escaped, and * (PostgREST's wildcard) is dropped.
 */
export function likePattern(q: string): string {
  return `%${escapeLike(q)}%`;
}

/** Text matched literally by (I)LIKE, e.g. for a case-insensitive exact match on an email. */
export function escapeLike(text: string): string {
  return text.replace(/\*/g, "").replace(/[\\%_]/g, (char) => `\\${char}`);
}

const folded: Record<string, string> = {
  Č: "C",
  Ć: "C",
  Š: "S",
  Ž: "Z",
  Đ: "D",
  č: "c",
  ć: "c",
  š: "s",
  ž: "z",
  đ: "d",
};

/** The same mapping as customer.search_text in the database (migration 0007). */
export function foldDiacritics(text: string): string {
  return text.replace(/[ČĆŠŽĐčćšžđ]/g, (char) => folded[char] ?? char);
}

/** Inclusive row range of a page, for supabase-js .range(). */
export function pageRange(page: number): [number, number] {
  const from = (page - 1) * pageSize;
  return [from, from + pageSize - 1];
}

export function customerListHref(
  query: CustomerListQuery,
  overrides: Partial<CustomerListQuery> = {},
): string {
  const { q, status, page } = { ...query, ...overrides };
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/customers?${search}` : "/customers";
}
