import { z } from "zod";
import { languages } from "./customers";
import { isoDate } from "./fields";
import { meterTypes, propertyFeatures, propertyTypes } from "./properties";
import { answerResults, findingUrgencies, meterWarnings } from "./reports";
import { staffRoles } from "./roles";
import { geoPointSchema } from "./route";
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

/**
 * A phone number as people write it: 6–15 digits, may start with + or (, and may contain spaces,
 * ( ), / and -; trimmed. The same rule as public.set_tenant_phone (migration 0032).
 */
export const phoneNumberSchema = z
  .string()
  .trim()
  .max(30)
  .regex(/^\+?[0-9(][0-9 ()/-]*[0-9]$/)
  .refine((value) => {
    const digits = value.replace(/[^0-9]/g, "").length;
    return digits >= 6 && digits <= 15;
  });

/**
 * The tenant's phone numbers (settings "phones"): the office's for the pilot; another kind
 * (an on-call number) can be added later as one more optional key.
 */
export const tenantPhonesSchema = z.object({
  office: phoneNumberSchema.nullable().catch(null).default(null),
});
export type TenantPhones = z.infer<typeof tenantPhonesSchema>;

/** GET /api/v1/me */
export const meSchema = z.object({
  id: uuid,
  fullName: z.string(),
  email: z.string().nullable(),
  role: z.enum(staffRoles).nullable(),
  tenantId: uuid.nullable(),
  /** "Pozovi kancelariju" (field app PR 4); a copy saved before PR 4 reads as none. */
  phones: tenantPhonesSchema.default({ office: null }),
  /** The user's own phone (technician profile, migration 0034); defaults read older copies. */
  phone: z.string().nullable().default(null),
  /** The app language the user chose; null follows the phone's language. */
  appLanguage: z.enum(languages).nullable().default(null),
  /** Push notifications and the app's local notices on or off. */
  pushEnabled: z.boolean().default(true),
  /**
   * Where the suggested visit order starts (FA-02; migration 0036); null when not set, and in a
   * copy saved before the map. A stored value that does not pass the rule reads as none.
   */
  officeLocation: geoPointSchema.nullable().catch(null).default(null),
});
export type Me = z.infer<typeof meSchema>;

/**
 * PATCH /api/v1/me (technician profile, decided 2026-12-17): only the fields given change.
 * The same rules as public.update_my_profile (migration 0034); an empty phone clears it.
 */
export const profileUpdateBodySchema = z
  .object({
    fullName: z.string().trim().min(1).max(100).optional(),
    phone: z.union([z.literal("").transform(() => null), z.null(), phoneNumberSchema]).optional(),
    appLanguage: z.enum(languages).nullable().optional(),
    pushEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: "Nothing to change" });
export type ProfileUpdateBody = z.input<typeof profileUpdateBodySchema>;

/**
 * POST /api/v1/me/password: the current password and the new one, 12 to 72 characters (the
 * portal's rule; 72 is bcrypt's limit). Supabase may still refuse a weak one.
 */
export const passwordChangeBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(12).max(72),
  })
  .strict();
export type PasswordChangeBody = z.infer<typeof passwordChangeBodySchema>;

const propertySummarySchema = z.object({
  id: uuid,
  name: z.string(),
  street: z.string(),
  city: z.string(),
  /** GPS for the visit order and the map (FA-02); a copy saved before that reads as none. */
  latitude: z.number().nullable().default(null),
  longitude: z.number().nullable().default(null),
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

/**
 * GET /api/v1/work-orders/{id}/history: the property's last published visits (at most 3, newest
 * first) as the technician needs them on site: what was found and the meter readings. No prices,
 * internal or owner notes, or technician (decided 2026-12-15).
 */
export const fieldHistorySchema = z.object({
  visits: z
    .array(
      z.object({
        id: uuid,
        type: z.enum(workOrderTypes),
        completedAt: instant.nullable(),
        findings: z.array(
          z.object({
            itemLabel: nullableText,
            roomName: nullableText,
            result: z.enum(answerResults),
            note: nullableText,
            urgency: z.enum(findingUrgencies).nullable(),
            resolvedOnSite: z.boolean(),
          }),
        ),
        readings: z.array(
          z.object({
            meterId: uuid,
            label: nullableText,
            meterType: z.enum(meterTypes),
            unit: z.string(),
            value: z.number(),
            readAt: instant,
            warning: z.enum(meterWarnings).nullable(),
          }),
        ),
      }),
    )
    .max(3),
});
export type FieldHistory = z.infer<typeof fieldHistorySchema>;
export type FieldVisit = FieldHistory["visits"][number];

/**
 * POST /api/v1/work-orders/{id}/urgent-call: the technician tapped "Pozovi kancelariju" in the
 * prompt after an urgent finding (FA-32). Recorded on the finding's alert, first tap only.
 */
export const urgentCallBodySchema = z.object({
  itemId: uuid,
  roomId: uuid.nullable(),
  calledAt: instant,
});
export type UrgentCallBody = z.infer<typeof urgentCallBodySchema>;

/** The answer: when the call was recorded, or null when the finding raised no alert. */
export const urgentCallResultSchema = z.object({ calledOfficeAt: instant.nullable() });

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
