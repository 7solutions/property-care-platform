import { z } from "zod";
import { isoDate } from "./fields";
import { meterTypes, propertyFeatures, propertyTypes } from "./properties";
import { staffRoles } from "./roles";
import { PROPERTY_TIME_ZONE } from "./time";
import {
  addDays,
  utcToLocal,
  workOrderPriorities,
  workOrderStatuses,
  workOrderTypes,
} from "./work-orders";

// The field app's API (/api/v1, decided 2026-12-09). The portal builds these responses and the
// app validates every response against the same schemas, so a change on one side that the
// other does not know shows up as an error instead of a wrong screen. Each entity carries its
// id and, for orders, updatedAt: offline sync (field app PR 3) sends the same shapes.

const uuid = z.uuid();
const instant = z.iso.datetime({ offset: true });
const nullableText = z.string().nullable();

/** GET /api/v1/me */
export const meSchema = z.object({
  id: uuid,
  fullName: z.string(),
  email: z.string().nullable(),
  role: z.enum(staffRoles).nullable(),
  tenantId: uuid.nullable(),
});
export type Me = z.infer<typeof meSchema>;

const propertySummarySchema = z.object({
  id: uuid,
  name: z.string(),
  street: z.string(),
  city: z.string(),
});

/** One row of "Moji nalozi". */
export const fieldOrderSummarySchema = z.object({
  id: uuid,
  type: z.enum(workOrderTypes),
  status: z.enum(workOrderStatuses),
  priority: z.enum(workOrderPriorities),
  windowFrom: instant.nullable(),
  windowTo: instant.nullable(),
  property: propertySummarySchema,
  updatedAt: instant,
});
export type FieldOrderSummary = z.infer<typeof fieldOrderSummarySchema>;

/** GET /api/v1/work-orders */
export const fieldOrderListSchema = z.object({ orders: z.array(fieldOrderSummarySchema) });
export type FieldOrderList = z.infer<typeof fieldOrderListSchema>;

/**
 * GET /api/v1/work-orders/{id}. No access details: only whether they can be requested
 * (GET /api/v1/work-orders/{id}/access, audited). Unknown keys are dropped when parsed.
 */
export const fieldOrderDetailSchema = fieldOrderSummarySchema.extend({
  description: nullableText,
  property: propertySummarySchema.extend({
    postalCode: nullableText,
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    type: z.enum(propertyTypes),
    features: z.array(z.enum(propertyFeatures)),
    notes: nullableText,
  }),
  rooms: z.array(z.object({ id: uuid, name: z.string() })),
  checklist: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      photoRequired: z.boolean(),
      perRoom: z.boolean(),
    }),
  ),
  meters: z.array(
    z.object({
      id: uuid,
      meterType: z.enum(meterTypes),
      label: z.string(),
      unit: z.string(),
      serialNumber: nullableText,
      /** FA-26: the last two readings of earlier visits, newest first (for the warning). */
      history: z.array(z.object({ value: z.number(), readAt: z.string() })).max(2),
    }),
  ),
  hasAccessDetails: z.boolean(),
});
export type FieldOrderDetail = z.infer<typeof fieldOrderDetailSchema>;

/** GET /api/v1/work-orders/{id}/access: kept in memory only by the app, never on disk. */
export const fieldAccessSchema = z.object({
  keyLocation: nullableText,
  doorCode: nullableText,
  alarmCode: nullableText,
  neighbourName: nullableText,
  neighbourPhone: nullableText,
  notes: nullableText,
});
export type FieldAccess = z.infer<typeof fieldAccessSchema>;

/** Days shown after today in "Moji nalozi" (FA-01). */
export const upcomingDays = 7;
/** The widest range one list request may ask for. */
export const maxListDays = 31;

/** The local date (YYYY-MM-DD) of an instant in the properties' time zone. */
export function localDate(at: Date, timeZone: string = PROPERTY_TIME_ZONE): string {
  return utcToLocal(at.toISOString(), timeZone).date;
}

const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/**
 * Query of GET /api/v1/work-orders: local dates, both included. Defaults to today and the next
 * 7 days. Orders in progress and overdue scheduled orders are always returned.
 */
export const fieldListQuerySchema = (today: string) =>
  z
    .object({
      from: isoDate.default(today),
      to: isoDate.optional(),
    })
    .transform(({ from, to }) => ({ from, to: to ?? addDays(from, upcomingDays) }))
    .refine(({ from, to }) => daysBetween(from, to) >= 0 && daysBetween(from, to) <= maxListDays, {
      error: "invalidRange",
    });

export type FieldOrderGroups<T extends FieldOrderSummary> = {
  /** In progress (any day), overdue scheduled orders, and scheduled orders without a window. */
  current: T[];
  /** Scheduled, in progress or completed orders of the local day. */
  today: T[];
  /** The next 7 days, one entry per local day that has orders. */
  upcoming: { date: string; orders: T[] }[];
};

const byStart = (a: FieldOrderSummary, b: FieldOrderSummary) =>
  (a.windowFrom ?? "").localeCompare(b.windowFrom ?? "");

/** "Moji nalozi": orders grouped by local day in the properties' time zone (FA-01). */
export function groupFieldOrders<T extends FieldOrderSummary>(
  orders: readonly T[],
  today: string,
  timeZone: string = PROPERTY_TIME_ZONE,
): FieldOrderGroups<T> {
  const last = addDays(today, upcomingDays);
  const current: T[] = [];
  const todays: T[] = [];
  const upcoming = new Map<string, T[]>();
  for (const order of [...orders].sort(byStart)) {
    const day = order.windowFrom ? utcToLocal(order.windowFrom, timeZone).date : null;
    if (order.status === "in_progress") {
      current.push(order);
    } else if (day === today) {
      todays.push(order);
    } else if (day === null || day < today) {
      if (order.status !== "completed") current.push(order);
    } else if (day <= last) {
      upcoming.set(day, [...(upcoming.get(day) ?? []), order]);
    }
  }
  return {
    current,
    today: todays,
    upcoming: [...upcoming.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, list]) => ({ date, orders: list })),
  };
}
