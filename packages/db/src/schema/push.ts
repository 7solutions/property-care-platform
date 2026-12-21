import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authUsers } from "drizzle-orm/supabase";
import { baseColumns } from "./columns";
import { pushKindEnum, pushStatusEnum } from "./enums";
import { tenant } from "./tenancy";
import { workOrder } from "./work-orders";

// Push notifications (decided 2026-12-17, migration 0035). No policies: users reach the
// tables only through the functions of the migration, the sender (Edge Function push-send)
// through service-role functions.

/** A phone that receives the user's push messages (one row per app installation). */
export const pushDevice = pgTable(
  "push_device",
  {
    ...baseColumns,
    userId: uuid("user_id").notNull(),
    /** The app installation's own id; a phone that changes hands moves to the new user. */
    installationId: text("installation_id").notNull(),
    token: text("token").notNull(),
    platform: text("platform").notNull(),
    /** SHA-256 (hex) of the device's secret, which removes it without a session. */
    secretHash: text("secret_hash").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [authUsers.id],
      name: "push_device_user_fk",
    }).onDelete("cascade"),
    uniqueIndex("push_device_installation_idx").on(t.installationId),
    uniqueIndex("push_device_token_idx").on(t.token),
    index("push_device_user_idx").on(t.userId),
    check("push_device_platform", sql`${t.platform} in ('android', 'ios')`),
  ],
).enableRLS();

/** The outbox: one message per user and order change, merged while it waits (20 s). */
export const pushMessage = pgTable(
  "push_message",
  {
    ...baseColumns,
    userId: uuid("user_id").notNull(),
    workOrderId: uuid("work_order_id").notNull(),
    kind: pushKindEnum("kind").notNull(),
    /** The order's window when the message was written (the text shows its date and time). */
    windowFrom: timestamp("window_from", { withTimezone: true, mode: "date" }),
    windowTo: timestamp("window_to", { withTimezone: true, mode: "date" }),
    status: pushStatusEnum("status").notNull().default("pending"),
    dueAt: timestamp("due_at", { withTimezone: true, mode: "date" })
      .notNull()
      .default(sql`now() + interval '20 seconds'`),
    attempts: integer("attempts").notNull().default(0),
    claimedAt: timestamp("claimed_at", { withTimezone: true, mode: "date" }),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    lastError: text("last_error"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [authUsers.id],
      name: "push_message_user_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workOrderId],
      foreignColumns: [workOrder.id],
      name: "push_message_work_order_fk",
    }).onDelete("cascade"),
    uniqueIndex("push_message_one_pending_idx")
      .on(t.userId, t.workOrderId)
      .where(sql`${t.status} = 'pending'`),
    index("push_message_due_idx").on(t.status, t.dueAt),
  ],
).enableRLS();

/** Expo's ticket per message and device, until its receipt is read (after 15 minutes). */
export const pushTicket = pgTable(
  "push_ticket",
  {
    ...baseColumns,
    messageId: uuid("message_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    foreignKey({
      columns: [t.messageId],
      foreignColumns: [pushMessage.id],
      name: "push_ticket_message_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.deviceId],
      foreignColumns: [pushDevice.id],
      name: "push_ticket_device_fk",
    }).onDelete("cascade"),
    uniqueIndex("push_ticket_ticket_idx").on(t.ticketId),
    index("push_ticket_created_idx").on(t.createdAt),
  ],
).enableRLS();
