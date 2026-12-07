import {
  workOrderStatuses,
  workOrderTypes,
  type WorkOrderStatus,
  type WorkOrderType,
} from "@pcp/shared";
import { z } from "zod";

/** Work order list: search, status, type, technician and page, from the URL. */
export type WorkOrderListQuery = {
  q: string;
  status: WorkOrderStatus | null;
  type: WorkOrderType | null;
  technicianId: string | null;
  page: number;
};

type SearchParams = Record<string, string | string[] | undefined>;

const maxSearchLength = 100;
const uuid = z.uuid();

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const oneOf = <T extends string>(values: readonly T[], raw: string | undefined): T | null =>
  (values as readonly string[]).includes(raw ?? "") ? (raw as T) : null;

export function parseWorkOrderListQuery(params: SearchParams): WorkOrderListQuery {
  const q = (first(params.q) ?? "").trim().slice(0, maxSearchLength);
  const technician = uuid.safeParse(first(params.technician));
  const rawPage = first(params.page) ?? "";
  return {
    q,
    status: oneOf(workOrderStatuses, first(params.status)),
    type: oneOf(workOrderTypes, first(params.type)),
    technicianId: technician.success ? technician.data : null,
    page: /^[1-9][0-9]{0,5}$/.test(rawPage) ? Number(rawPage) : 1,
  };
}

export function workOrderListHref(
  query: WorkOrderListQuery,
  overrides: Partial<WorkOrderListQuery> = {},
): string {
  const { q, status, type, technicianId, page } = { ...query, ...overrides };
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (type) params.set("type", type);
  if (technicianId) params.set("technician", technicianId);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/work-orders?${search}` : "/work-orders";
}
