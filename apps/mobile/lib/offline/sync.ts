import {
  fieldOrderDetailSchema,
  maxHeldOrders,
  syncResponseSchema,
  type FieldOrderDetail,
  type SyncResponse,
} from "@pcp/shared";
import { ApiError, type ApiClient } from "../api/client";
import type { Blocked, VisitStore } from "../visit/store";
import { officeChanges, type OfficeField, type OrderCache } from "./orders";

export type OfficeChange = { orderId: string; fields: OfficeField[]; propertyName: string };

export type SyncOrdersResult = {
  /** Orders the office changed since the last sync, in a way the technician sees. */
  officeChanges: OfficeChange[];
  /** Orders the phone holds data of that were just blocked (taken away or cancelled). */
  blocked: { orderId: string; reason: Blocked }[];
  /** Blocked orders that were assigned back: unblocked, their failed commands queued again. */
  reassigned: string[];
};

/** A few pages are plenty; more would mean the server keeps answering `more` by mistake. */
const maxPages = 50;

function syncPath(since: string | null, held: string[]): string {
  const query = new URLSearchParams();
  if (since) query.set("since", since);
  if (held.length > 0) query.set("held", held.join(","));
  const text = query.toString().replace(/%2C/g, ",");
  return text ? `/api/v1/sync?${text}` : "/api/v1/sync";
}

/**
 * Brings the phone's copy of the assigned orders up to date (GET /api/v1/sync, FA-04) and
 * tells the visit store what happened to the orders it holds data of (docs/decisions.md,
 * 2026-12-14 sync): an order no longer assigned is blocked "unassigned" and its data kept;
 * a cancelled one is blocked "cancelled" (only then may the technician discard it); an order
 * assigned back is unblocked and its failed commands go back in the queue.
 *
 * Without a connection the ApiError is rethrown and the copy stays as it was.
 */
export async function syncOrders({
  api,
  cache,
  store,
}: {
  api: ApiClient;
  cache: OrderCache;
  store: VisitStore;
}): Promise<SyncOrdersResult> {
  const held = (await store.heldOrders()).slice(0, maxHeldOrders);
  const firstFill = (await cache.syncedAt()) === null;
  const known = await cache.versions();
  const reported = new Map<string, OfficeChange>();

  const keep = async (detail: FieldOrderDetail) => {
    const before = known.has(detail.id) ? await cache.get(detail.id) : null;
    await cache.put(detail);
    known.set(detail.id, detail.updatedAt);
    if (firstFill || !before) return;
    const fields = officeChanges(before, detail);
    if (fields.length === 0) return;
    await cache.addOfficeChange(detail.id, fields);
    const earlier = reported.get(detail.id)?.fields ?? [];
    const merged = (["window", "description", "priority"] as const).filter(
      (field) => fields.includes(field) || earlier.includes(field),
    );
    reported.set(detail.id, {
      orderId: detail.id,
      fields: merged,
      propertyName: detail.property.name,
    });
  };

  let since = await cache.cursor();
  let last: SyncResponse | null = null;
  const cancelled = new Set<string>();
  for (let page = 0; page < maxPages; page++) {
    // Held orders are named once: the first answer says which of them were cancelled.
    const answer = await api.get(
      syncPath(since, page === 0 ? held.map((order) => order.orderId) : []),
      syncResponseSchema,
    );
    for (const detail of answer.changed) await keep(detail);
    for (const id of answer.cancelled) cancelled.add(id);
    await cache.setCursor(answer.cursor);
    since = answer.cursor;
    last = answer;
    if (!answer.more) break;
  }
  if (!last) return { officeChanges: [], blocked: [], reassigned: [] };

  const assigned = new Map(last.assigned.map((order) => [order.id, order.updatedAt]));
  await cache.remove([...known.keys()].filter((id) => !assigned.has(id)));
  for (const id of known.keys()) if (!assigned.has(id)) known.delete(id);

  // Assigned orders the copy lacks, or has an older version of (a missed change).
  for (const [id, updatedAt] of assigned) {
    const have = known.get(id);
    if (have !== undefined && have >= updatedAt) continue;
    try {
      await keep(
        await api.get(`/api/v1/work-orders/${encodeURIComponent(id)}`, fieldOrderDetailSchema),
      );
    } catch (error) {
      // Taken away between the two requests: the next sync drops it.
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) continue;
      throw error;
    }
  }

  const blocked: SyncOrdersResult["blocked"] = [];
  const reassigned: string[] = [];
  for (const order of held) {
    const reason: Blocked | null = cancelled.has(order.orderId)
      ? "cancelled"
      : assigned.has(order.orderId)
        ? null
        : "unassigned";
    if (reason === order.blocked) continue;
    if (reason) {
      // A cancelled order stays cancelled; one taken away is not "less" blocked by it.
      if (order.blocked === "cancelled" && reason === "unassigned") continue;
      await store.setBlocked(order.orderId, reason);
      blocked.push({ orderId: order.orderId, reason });
    } else {
      await store.retry(order.orderId);
      reassigned.push(order.orderId);
    }
  }

  return { officeChanges: [...reported.values()], blocked, reassigned };
}
