import { z } from "zod";
import { fieldOrderDetailSchema } from "./field";

// The field app's offline sync (docs/fsd.md §7, §9; field app PR 3a, decided 2026-12-15).
//
// Writes: every write of the report API takes an Idempotency-Key header (the app's command id,
// made on the phone). The server keeps the successful answer per user and key for 30 days and
// gives it back when the same request comes again; the same key with another request is refused
// (422, idempotency_key_reused). POST /api/v1/sync carries several such writes at once: each
// command is exactly the request of one single endpoint (commandRoute), runs through the same
// code, and is answered with what that endpoint would answer.
//
// Reads: GET /api/v1/sync tells the app what changed on its orders, and which orders it still
// holds data of were cancelled (only then may the app offer to discard that data).

/** An Idempotency-Key: 1 to 255 visible ASCII characters (the app sends a UUID). */
export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[\x21-\x7e]+$/);

/** The writes the sync batch carries; POST /uploads is not one (it only signs an upload URL). */
export const syncCommandTypes = [
  "start",
  "answers",
  "meterReadings",
  "photo",
  "removePhoto",
  "submit",
  "urgentCall",
] as const;
export type SyncCommandType = (typeof syncCommandTypes)[number];

const uuid = z.uuid();

const commandBase = {
  /** The Idempotency-Key of this write. */
  id: idempotencyKeySchema,
  workOrderId: uuid,
  /** The single endpoint's body; its own schema checks it when the command runs. */
  body: z.unknown().optional(),
};

export const syncCommandSchema = z.discriminatedUnion("type", [
  z.object({
    ...commandBase,
    type: z.enum(["start", "answers", "meterReadings", "photo", "submit", "urgentCall"]),
  }),
  z.object({ ...commandBase, type: z.literal("removePhoto"), photoId: uuid }),
]);
export type SyncCommand = z.infer<typeof syncCommandSchema>;

/** The most commands one batch carries. */
export const maxSyncCommands = 50;

/** POST /api/v1/sync */
export const syncBatchSchema = z.object({
  commands: z.array(syncCommandSchema).min(1).max(maxSyncCommands),
});
export type SyncBatch = z.infer<typeof syncBatchSchema>;

/** Method and path of the single endpoint a command stands for (also the key's request). */
export function commandRoute(command: {
  type: SyncCommandType;
  workOrderId: string;
  photoId?: string;
}): { method: "POST" | "PUT" | "DELETE"; path: string } {
  const order = `/api/v1/work-orders/${command.workOrderId}`;
  switch (command.type) {
    case "start":
      return { method: "POST", path: `${order}/start` };
    case "answers":
      return { method: "PUT", path: `${order}/answers` };
    case "meterReadings":
      return { method: "PUT", path: `${order}/meter-readings` };
    case "photo":
      return { method: "POST", path: `${order}/photos` };
    case "removePhoto":
      return { method: "DELETE", path: `${order}/photos/${command.photoId}` };
    case "submit":
      return { method: "POST", path: `${order}/submit` };
    case "urgentCall":
      return { method: "POST", path: `${order}/urgent-call` };
  }
}

/**
 * JSON with object keys sorted (arrays keep their order, undefined is left out), so the same
 * body gives the same hash however its keys were ordered. No body counts as {}.
 */
export function canonicalJson(value: unknown): string {
  const sorted = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sorted);
    if (item !== null && typeof item === "object") {
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .filter((name) => (item as Record<string, unknown>)[name] !== undefined)
          .map((name) => [name, sorted((item as Record<string, unknown>)[name])]),
      );
    }
    return item;
  };
  return JSON.stringify(sorted(value === undefined ? {} : value));
}

/** The most order ids GET /api/v1/sync asks about at once (public.field_cancelled_orders). */
export const maxHeldOrders = 200;

/** GET /api/v1/sync?since=&held= */
export const syncQuerySchema = z.object({
  /** The cursor of the previous answer; without it every assigned order counts as changed. */
  since: z.iso
    .datetime({ offset: true })
    .optional()
    .transform((value) => value ?? null),
  /** Orders the app still holds data of, comma-separated. */
  held: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(",") : []))
    .pipe(z.array(uuid).max(maxHeldOrders)),
});
export type SyncQuery = z.output<typeof syncQuerySchema>;

/** The answer of GET /api/v1/sync. */
export const syncResponseSchema = z.object({
  /** Send as `since` next time. A little before now: a change being saved is not missed. */
  cursor: z.iso.datetime({ offset: true }),
  /** Every order assigned to the caller now, with its version: anything else is gone. */
  assigned: z.array(z.object({ id: uuid, updatedAt: z.iso.datetime({ offset: true }) })),
  /** Assigned orders changed since `since` (oldest first), without access details. */
  changed: z.array(fieldOrderDetailSchema),
  /** More changed orders than one answer holds: ask again with the new cursor. */
  more: z.boolean(),
  /** Of the held orders, those cancelled while still assigned to the caller. */
  cancelled: z.array(uuid),
});
export type SyncResponse = z.infer<typeof syncResponseSchema>;

/**
 * Why the server refused a write, as a code the app translates (bs/de/en); the server's message
 * stays English for logs. An unknown or missing reason is shown as a general refusal.
 */
export const rejectionReasons = [
  "not_signed_in",
  "not_allowed",
  "two_factor_required",
  "invalid_body",
  "invalid_idempotency_key",
  "idempotency_key_reused",
  "earlier_command_failed",
  "unavailable",
  "work_order_not_found",
  "not_scheduled",
  "not_in_progress",
  "position_invalid",
  "item_not_on_checklist",
  "item_per_room",
  "item_not_per_room",
  "room_not_on_property",
  "answer_first",
  "answer_other_order",
  "meter_inactive",
  "reading_id_taken",
  "photo_id_taken",
  "photo_not_uploaded",
  "photo_rejected",
  "photo_not_found",
  "not_own_photo",
  "time_spent_invalid",
  "incomplete",
  // The own profile and password (technician profile, migration 0034).
  "name_invalid",
  "phone_invalid",
  "language_invalid",
  "current_password_wrong",
  "password_weak",
  "too_many_attempts",
] as const;
export type RejectionReason = (typeof rejectionReasons)[number];
