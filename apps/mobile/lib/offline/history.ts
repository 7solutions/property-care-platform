import { fieldHistorySchema, type FieldHistory, type FieldVisit } from "@pcp/shared";
import { ApiError, type ApiClient } from "../api/client";
import type { SqlDb } from "../visit/sql";
import type { OrderCache } from "./orders";

// Field app PR 4 (decided 2026-12-15): the last 3 published visits of an open order's property,
// as GET /api/v1/work-orders/{id}/history gives them (findings and meter readings; no prices,
// notes or names), kept on the phone so the order detail shows them without a connection.
// Fetched after the order sync, again when older than historyMaxAgeMs, and removed with the
// order or once it is no longer open (the server shows it only for open orders).

/** A copy older than this is fetched again (visits are published a few times a month). */
export const historyMaxAgeMs = 6 * 60 * 60_000;
/** At most this many fetches per sync, so a first sync with many orders stays short. */
export const historyFetchesPerSync = 10;

const openStatuses: ReadonlySet<string> = new Set(["scheduled", "in_progress"]);

export type CachedHistory = { visits: FieldVisit[]; fetchedAt: string };

export type HistoryCache = ReturnType<typeof createHistoryCache>;

export function createHistoryCache(db: SqlDb, userId: string, now: () => Date = () => new Date()) {
  return {
    async get(orderId: string): Promise<CachedHistory | null> {
      const row = await db.first<{ history: string; fetched_at: string }>(
        "SELECT history, fetched_at FROM order_history WHERE user_id = ? AND order_id = ?",
        [userId, orderId],
      );
      if (!row) return null;
      const parsed = fieldHistorySchema.safeParse(JSON.parse(row.history));
      return parsed.success ? { visits: parsed.data.visits, fetchedAt: row.fetched_at } : null;
    },

    async fetchedAt(): Promise<Map<string, string>> {
      const rows = await db.all<{ order_id: string; fetched_at: string }>(
        "SELECT order_id, fetched_at FROM order_history WHERE user_id = ?",
        [userId],
      );
      return new Map(rows.map((row) => [row.order_id, row.fetched_at]));
    },

    async put(orderId: string, history: FieldHistory): Promise<void> {
      await db.run(
        `INSERT INTO order_history (user_id, order_id, fetched_at, history) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, order_id) DO UPDATE SET fetched_at = excluded.fetched_at, history = excluded.history`,
        [userId, orderId, now().toISOString(), JSON.stringify(history)],
      );
    },

    async remove(orderId: string): Promise<void> {
      await db.run("DELETE FROM order_history WHERE user_id = ? AND order_id = ?", [
        userId,
        orderId,
      ]);
    },
  };
}

/**
 * Brings the copies up to date after an order sync: drops those of orders no longer open, then
 * fetches missing and old ones, the earliest visit first. Never throws: the history is a help,
 * not part of the sync. No connection stops it until the next sync.
 */
export async function refreshHistories({
  api,
  cache,
  history,
  now = () => new Date(),
}: {
  api: ApiClient;
  cache: OrderCache;
  history: HistoryCache;
  now?: () => Date;
}): Promise<void> {
  const orders = await cache.list();
  const open = orders
    .filter((order) => openStatuses.has(order.status))
    .sort((a, b) => (a.windowFrom ?? "").localeCompare(b.windowFrom ?? ""));
  const openIds = new Set(open.map((order) => order.id));
  const fetched = await history.fetchedAt();
  for (const orderId of fetched.keys()) if (!openIds.has(orderId)) await history.remove(orderId);

  const cutoff = now().getTime() - historyMaxAgeMs;
  const due = open
    .filter((order) => {
      const at = fetched.get(order.id);
      return at === undefined || Date.parse(at) <= cutoff;
    })
    .slice(0, historyFetchesPerSync);
  for (const order of due) {
    try {
      const answer = await api.get(
        `/api/v1/work-orders/${encodeURIComponent(order.id)}/history`,
        fieldHistorySchema,
      );
      await history.put(order.id, answer);
    } catch (error) {
      if (error instanceof ApiError && (error.kind === "notFound" || error.kind === "forbidden")) {
        await history.remove(order.id);
        continue;
      }
      if (error instanceof ApiError && (error.retryable || error.kind === "unauthorized")) return;
      // Anything else (an answer that does not match): this order waits for the next sync.
    }
  }
}
