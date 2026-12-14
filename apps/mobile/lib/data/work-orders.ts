import {
  fieldAccessSchema,
  fieldOrderDetailSchema,
  fieldOrderListSchema,
  meSchema,
  type FieldAccess,
  type FieldOrderDetail,
  type FieldOrderSummary,
  type Me,
} from "@pcp/shared";
import type { ApiClient } from "../api/client";
import { fieldReportSchema, type FieldReport } from "../visit/report";

/**
 * What the screens read, behind one boundary. PR 1 reads straight from the API; PR 3 puts a
 * SQLite-backed implementation with the same methods in front of it (read from the device,
 * sync in the background) and adds commands (start, answer, photo, submit) that go through an
 * outbox. Screens never call the API client themselves.
 */
export type FieldRepository = {
  me(): Promise<Me>;
  listOrders(range?: { from: string; to: string }): Promise<FieldOrderSummary[]>;
  getOrder(id: string): Promise<FieldOrderDetail>;
  /**
   * Access details (key, codes, neighbour). Never cached or stored: every call is a fresh,
   * audited request, and the screen keeps the result in memory only.
   */
  getAccess(id: string): Promise<FieldAccess>;
  /** What is saved on the server for a visit in progress (to resume it on this phone). */
  getReport(id: string): Promise<FieldReport>;
};

export function createOnlineRepository(api: ApiClient): FieldRepository {
  return {
    me: () => api.get("/api/v1/me", meSchema),
    async listOrders(range) {
      const query = range
        ? `?${new URLSearchParams({ from: range.from, to: range.to }).toString()}`
        : "";
      const { orders } = await api.get(`/api/v1/work-orders${query}`, fieldOrderListSchema);
      return orders;
    },
    getOrder: (id) =>
      api.get(`/api/v1/work-orders/${encodeURIComponent(id)}`, fieldOrderDetailSchema),
    getAccess: (id) =>
      api.get(`/api/v1/work-orders/${encodeURIComponent(id)}/access`, fieldAccessSchema),
    getReport: (id) =>
      api.get(`/api/v1/work-orders/${encodeURIComponent(id)}/report`, fieldReportSchema),
  };
}
