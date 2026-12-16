import type { FieldOrderSummary } from "@pcp/shared";
import { ApiError, problemOf } from "../api/client";
import type { CachedHistory, HistoryCache } from "../offline/history";
import { isOrderOpen } from "../visit/answer";
import type { OrderCache } from "../offline/orders";
import type { FieldRepository } from "./work-orders";

export type CachedOrders = {
  orders: FieldOrderSummary[];
  /** When the copy was last brought up to date (server time); null: not yet. */
  syncedAt: string | null;
};

export type OfflineRepository = FieldRepository & {
  cachedOrders(): Promise<CachedOrders>;
  officeChange: OrderCache["officeChange"];
  dismissOfficeChange: OrderCache["dismissOfficeChange"];
  /**
   * The property's last published visits for an open order: the phone's copy, or fetched at once
   * when there is none yet (then kept). Null without a copy and a connection, and for an order
   * that is not open (the server shows the history only while the order is open).
   */
  history(orderId: string, status: string): Promise<CachedHistory | null>;
  /** The office phone from the saved profile ("Pozovi kancelariju"); null when none is set. */
  officePhone(): Promise<string | null>;
};

/**
 * The signed-in technician's repository (field app PR 3b, FA-04): orders come from the phone's
 * copy, which the visit service's sync keeps up to date (lib/offline/sync.ts), so the screens
 * open without a connection. Access details and the server's report are always fresh requests
 * and are never stored.
 */
export function createOfflineRepository({
  online,
  cache,
  history,
}: {
  online: FieldRepository;
  cache: OrderCache;
  history: HistoryCache;
}): OfflineRepository {
  return {
    async me() {
      try {
        const me = await online.me();
        await cache.saveMe(me);
        return me;
      } catch (error) {
        if (error instanceof ApiError && problemOf(error) !== "other") {
          const saved = await cache.me();
          if (saved) return saved;
        }
        throw error;
      }
    },
    listOrders: () => cache.list(),
    async cachedOrders() {
      return { orders: await cache.list(), syncedAt: await cache.syncedAt() };
    },
    async getOrder(id) {
      const saved = await cache.get(id);
      if (saved) return saved;
      // Not in the copy yet (assigned a moment ago): the next sync keeps it up to date.
      const order = await online.getOrder(id);
      await cache.put(order);
      return order;
    },
    getAccess: (id) => online.getAccess(id),
    getReport: (id) => online.getReport(id),
    getHistory: (id) => online.getHistory(id),
    officeChange: (id) => cache.officeChange(id),
    dismissOfficeChange: (id) => cache.dismissOfficeChange(id),
    async history(id, status) {
      if (!isOrderOpen(status)) return null;
      const saved = await history.get(id);
      if (saved) return saved;
      try {
        await history.put(id, await online.getHistory(id));
        return await history.get(id);
      } catch {
        // No connection, or no longer open on the server: the next sync tries again.
        return null;
      }
    },
    async officePhone() {
      return (await cache.me())?.phones.office ?? null;
    },
  };
}
