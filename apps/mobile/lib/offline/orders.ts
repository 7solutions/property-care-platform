import {
  fieldOrderDetailSchema,
  meSchema,
  type FieldOrderDetail,
  type FieldOrderSummary,
  type Me,
} from "@pcp/shared";
import type { SqlDb } from "../visit/sql";

/** What of an order the office may change and the technician is told about (docs/fsd.md §7). */
export type OfficeField = "window" | "description" | "priority";

const summaryOf = (detail: FieldOrderDetail): FieldOrderSummary => ({
  id: detail.id,
  type: detail.type,
  status: detail.status,
  priority: detail.priority,
  windowFrom: detail.windowFrom,
  windowTo: detail.windowTo,
  property: {
    id: detail.property.id,
    name: detail.property.name,
    street: detail.property.street,
    city: detail.property.city,
    latitude: detail.property.latitude,
    longitude: detail.property.longitude,
  },
  updatedAt: detail.updatedAt,
});

/** A row that no longer matches the schema (an older app version wrote it) is dropped. */
const parseDetail = (json: string): FieldOrderDetail | null => {
  try {
    const parsed = fieldOrderDetailSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export type OrderCache = ReturnType<typeof createOrderCache>;

/**
 * The phone's copy of the technician's assigned orders (FA-04), filled by sync (lib/offline/
 * sync.ts) and read by the screens without the network. One copy per signed-in user. Access
 * details are never part of an order detail, so they never reach this table.
 */
export function createOrderCache(db: SqlDb, userId: string, now: () => Date = () => new Date()) {
  return {
    userId,

    async list(): Promise<FieldOrderSummary[]> {
      const rows = await db.all<{ detail: string }>(
        "SELECT detail FROM order_cache WHERE user_id = ?",
        [userId],
      );
      return rows.flatMap((row) => {
        const detail = parseDetail(row.detail);
        return detail ? [summaryOf(detail)] : [];
      });
    },

    async get(orderId: string): Promise<FieldOrderDetail | null> {
      const row = await db.first<{ detail: string }>(
        "SELECT detail FROM order_cache WHERE user_id = ? AND order_id = ?",
        [userId, orderId],
      );
      return row ? parseDetail(row.detail) : null;
    },

    /** Versions of the orders on the phone, to compare with the server's list. */
    async versions(): Promise<Map<string, string>> {
      const rows = await db.all<{ order_id: string; updated_at: string }>(
        "SELECT order_id, updated_at FROM order_cache WHERE user_id = ?",
        [userId],
      );
      return new Map(rows.map((row) => [row.order_id, row.updated_at]));
    },

    async put(detail: FieldOrderDetail, tx: SqlDb = db): Promise<void> {
      await tx.run(
        `INSERT INTO order_cache (user_id, order_id, updated_at, detail) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, order_id) DO UPDATE SET updated_at = excluded.updated_at, detail = excluded.detail`,
        [userId, detail.id, detail.updatedAt, JSON.stringify(detail)],
      );
    },

    async remove(orderIds: string[], tx: SqlDb = db): Promise<void> {
      for (const orderId of orderIds) {
        await tx.run("DELETE FROM order_cache WHERE user_id = ? AND order_id = ?", [
          userId,
          orderId,
        ]);
        await tx.run("DELETE FROM office_change WHERE user_id = ? AND order_id = ?", [
          userId,
          orderId,
        ]);
        await tx.run("DELETE FROM order_history WHERE user_id = ? AND order_id = ?", [
          userId,
          orderId,
        ]);
      }
    },

    async cursor(): Promise<string | null> {
      const row = await db.first<{ cursor: string | null }>(
        "SELECT cursor FROM sync_state WHERE user_id = ?",
        [userId],
      );
      return row?.cursor ?? null;
    },

    /**
     * When the copy was last brought up to date, by the server clock (the cursor of the last
     * answer); null: never, so there is nothing to show yet.
     */
    async syncedAt(): Promise<string | null> {
      const row = await db.first<{ synced_at: string | null }>(
        "SELECT synced_at FROM sync_state WHERE user_id = ?",
        [userId],
      );
      return row?.synced_at ?? null;
    },

    async setCursor(cursor: string, tx: SqlDb = db): Promise<void> {
      await tx.run(
        `INSERT INTO sync_state (user_id, cursor, synced_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET cursor = excluded.cursor, synced_at = excluded.synced_at`,
        [userId, cursor, cursor],
      );
    },

    async me(): Promise<Me | null> {
      const row = await db.first<{ me: string | null }>(
        "SELECT me FROM sync_state WHERE user_id = ?",
        [userId],
      );
      if (!row?.me) return null;
      const parsed = meSchema.safeParse(JSON.parse(row.me));
      return parsed.success ? parsed.data : null;
    },

    async saveMe(me: Me): Promise<void> {
      await db.run(
        `INSERT INTO sync_state (user_id, me) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET me = excluded.me`,
        [userId, JSON.stringify(me)],
      );
    },

    /** The office changed the order and the technician has not dismissed the banner yet. */
    async officeChange(orderId: string): Promise<OfficeField[] | null> {
      const row = await db.first<{ fields: string }>(
        "SELECT fields FROM office_change WHERE user_id = ? AND order_id = ?",
        [userId, orderId],
      );
      return row ? (JSON.parse(row.fields) as OfficeField[]) : null;
    },

    async addOfficeChange(orderId: string, fields: OfficeField[], tx: SqlDb = db): Promise<void> {
      const existing = await tx.first<{ fields: string }>(
        "SELECT fields FROM office_change WHERE user_id = ? AND order_id = ?",
        [userId, orderId],
      );
      const merged = [
        ...new Set([
          ...(existing ? (JSON.parse(existing.fields) as OfficeField[]) : []),
          ...fields,
        ]),
      ];
      const order: OfficeField[] = ["window", "description", "priority"];
      await tx.run(
        `INSERT INTO office_change (user_id, order_id, fields, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, order_id) DO UPDATE SET fields = excluded.fields, created_at = excluded.created_at`,
        [
          userId,
          orderId,
          JSON.stringify(order.filter((field) => merged.includes(field))),
          now().toISOString(),
        ],
      );
    },

    async dismissOfficeChange(orderId: string): Promise<void> {
      await db.run("DELETE FROM office_change WHERE user_id = ? AND order_id = ?", [
        userId,
        orderId,
      ]);
    },
  };
}

/** The fields the office changed between two versions of an order. */
export function officeChanges(before: FieldOrderDetail, after: FieldOrderDetail): OfficeField[] {
  const fields: OfficeField[] = [];
  if (before.windowFrom !== after.windowFrom || before.windowTo !== after.windowTo) {
    fields.push("window");
  }
  if ((before.description ?? "") !== (after.description ?? "")) fields.push("description");
  if (before.priority !== after.priority) fields.push("priority");
  return fields;
}
