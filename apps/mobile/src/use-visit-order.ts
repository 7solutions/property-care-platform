import { fieldOrderDetailSchema, type FieldOrderDetail } from "@pcp/shared";
import { useCallback, useEffect, useState } from "react";
import { ApiError, problemOf } from "../lib/api/client";
import { useLoad, type LoadState } from "./use-load";
import { useVisitService } from "./visit";

/** The order as saved on the phone when the visit started (no access details). */
async function snapshotOf(
  service: ReturnType<typeof useVisitService>["service"],
  id: string,
): Promise<FieldOrderDetail | null> {
  const parsed = fieldOrderDetailSchema.safeParse(await service.orderSnapshot(id));
  return parsed.success ? parsed.data : null;
}

/** Counts the visit service's notifications (every change and every sync), to read again. */
export function useSyncTick(): number {
  const { service } = useVisitService();
  const [tick, setTick] = useState(0);
  useEffect(() => service.subscribe(() => setTick((value) => value + 1)), [service]);
  return tick;
}

export type OrderDetailState = LoadState<FieldOrderDetail> & {
  /** Why the last sync could not bring the orders up to date (the copy is shown). */
  stale: ApiError | null;
};

/**
 * The order detail screen, from the phone's copy (FA-04), read again after every sync. An order
 * no longer in the copy (taken away, cancelled) is shown from the visit's own copy while the
 * phone holds its data. Pull to refresh runs a sync.
 */
export function useOrderDetail(id: string): OrderDetailState {
  const { service, repository } = useVisitService();
  const tick = useSyncTick();
  const load = useCallback(async () => {
    try {
      const order = await repository.getOrder(id);
      if (await service.get(id)) await service.saveOrderSnapshot(id, order);
      return order;
    } catch (error) {
      if (
        error instanceof ApiError &&
        (problemOf(error) !== "other" || error.kind === "notFound" || error.kind === "forbidden")
      ) {
        const snapshot = await snapshotOf(service, id);
        if (snapshot) return snapshot;
      }
      throw error;
    }
    // tick: read again after every sync and change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repository, service, id, tick]);
  const state = useLoad(load);
  const [syncing, setSyncing] = useState(false);
  const refresh = useCallback(() => {
    setSyncing(true);
    void service.sync().finally(() => setSyncing(false));
  }, [service]);
  return { ...state, refreshing: syncing, refresh, stale: service.ordersError() };
}

/**
 * The visit screens work from the phone's copy, so they open at once without a connection;
 * only when there is none (it should not happen) do they ask the server.
 */
export function useVisitOrder(id: string): LoadState<FieldOrderDetail> {
  const { service, repository } = useVisitService();
  const load = useCallback(async () => {
    const snapshot = await snapshotOf(service, id);
    if (snapshot) return snapshot;
    const order = await repository.getOrder(id);
    await service.saveOrderSnapshot(id, order);
    return order;
  }, [repository, service, id]);
  return useLoad(load);
}
