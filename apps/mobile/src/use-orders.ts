import { useCallback, useEffect, useState } from "react";
import type { ApiError } from "../lib/api/client";
import type { CachedOrders } from "../lib/data/offline";
import { useSession } from "./session";
import { quietly } from "./save";
import { useVisitService } from "./visit";

export type OrdersState = {
  data: CachedOrders | undefined;
  /** Why the last sync could not bring the orders up to date (the copy is shown meanwhile). */
  error: ApiError | null;
  /** The copy was never filled and no sync has finished yet. */
  loading: boolean;
  refreshing: boolean;
  refresh: () => void;
};

/**
 * "Moji nalozi" from the phone's copy (FA-04): read again after every sync, so the list opens
 * without a connection and follows the office's changes. Pull to refresh runs a sync.
 */
export function useOrders(): OrdersState {
  const { service, repository } = useVisitService();
  const { signOut } = useSession();
  const [data, setData] = useState<CachedOrders>();
  const [error, setError] = useState<ApiError | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const read = useCallback(() => {
    quietly(repository.cachedOrders(), (orders) => {
      setData(orders);
      setError(service.ordersError());
    });
  }, [repository, service]);

  useEffect(() => {
    read();
    return service.subscribe(read);
  }, [service, read]);

  useEffect(() => {
    if (error?.kind === "unauthorized") void signOut();
  }, [error, signOut]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void service.sync().finally(() => setRefreshing(false));
  }, [service]);

  const loading = !data || (data.syncedAt === null && error === null);
  return { data, error, loading, refreshing, refresh };
}
