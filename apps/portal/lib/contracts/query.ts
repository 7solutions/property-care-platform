import { contractStatuses, type ContractStatus } from "@pcp/shared";
import { z } from "zod";

/** Contract list: search, effective status, package and page, from the URL (AP-30). */
export type ContractListQuery = {
  q: string;
  status: ContractStatus | null;
  packageId: string | null;
  page: number;
};

type SearchParams = Record<string, string | string[] | undefined>;

const maxSearchLength = 100;
const uuid = z.uuid();

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseContractListQuery(params: SearchParams): ContractListQuery {
  const q = (first(params.q) ?? "").trim().slice(0, maxSearchLength);
  const rawStatus = first(params.status) ?? "";
  const status = (contractStatuses as readonly string[]).includes(rawStatus)
    ? (rawStatus as ContractStatus)
    : null;
  const rawPackage = uuid.safeParse(first(params.package));
  const rawPage = first(params.page) ?? "";
  const page = /^[1-9][0-9]{0,5}$/.test(rawPage) ? Number(rawPage) : 1;
  return { q, status, packageId: rawPackage.success ? rawPackage.data : null, page };
}

export function contractListHref(
  query: ContractListQuery,
  overrides: Partial<ContractListQuery> = {},
): string {
  const { q, status, packageId, page } = { ...query, ...overrides };
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (packageId) params.set("package", packageId);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/contracts?${search}` : "/contracts";
}
