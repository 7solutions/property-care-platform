import { fieldOrderDetailSchema, type FieldOrderDetail } from "@pcp/shared";
import { useCallback } from "react";
import { ApiError, problemOf } from "../lib/api/client";
import { useServices } from "./services";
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

/**
 * The order detail screen: from the server, and the phone's copy refreshed when a visit is
 * under way; without a connection the copy is shown instead of an error.
 */
export function useOrderDetail(id: string): LoadState<FieldOrderDetail> {
  const { repository } = useServices();
  const { service } = useVisitService();
  const load = useCallback(async () => {
    try {
      const order = await repository.getOrder(id);
      await service.saveOrderSnapshot(id, order);
      return order;
    } catch (error) {
      if (error instanceof ApiError && problemOf(error) !== "other") {
        const snapshot = await snapshotOf(service, id);
        if (snapshot) return snapshot;
      }
      throw error;
    }
  }, [repository, service, id]);
  return useLoad(load);
}

/**
 * The visit screens work from the phone's copy, so they open at once without a connection;
 * only when there is none (it should not happen) do they ask the server.
 */
export function useVisitOrder(id: string): LoadState<FieldOrderDetail> {
  const { repository } = useServices();
  const { service } = useVisitService();
  const load = useCallback(async () => {
    const snapshot = await snapshotOf(service, id);
    if (snapshot) return snapshot;
    const order = await repository.getOrder(id);
    await service.saveOrderSnapshot(id, order);
    return order;
  }, [repository, service, id]);
  return useLoad(load);
}
