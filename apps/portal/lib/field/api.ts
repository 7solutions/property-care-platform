import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addDays,
  can,
  fieldAccessSchema,
  fieldHistorySchema,
  fieldOrderDetailSchema,
  fieldOrderListSchema,
  localToUtc,
  meSchema,
  PROPERTY_TIME_ZONE,
  type FieldAccess,
  type FieldHistory,
  type FieldOrderDetail,
  type FieldOrderList,
  type Me,
} from "@pcp/shared";
import type { Session } from "@/lib/auth/access";
import { signedInCaller } from "@/lib/reports/api";
import { ReportError } from "@/lib/reports/errors";
import type { ReportCaller } from "@/lib/reports/service";

// The field app's read API (/api/v1, decided 2026-12-09): who am I, my orders, one order, and
// the access details of an open order on request. The caller's own token decides everything:
// RLS shows a technician only their assigned orders (migration 0027), and the access details
// come only from public.work_order_access, which checks the open assignment and audits every
// read. These routes never use the service role. The response shapes are the Zod schemas in
// @pcp/shared (field.ts); each response is checked against them before it leaves.

/** Technicians (the field app) and office staff, always with two-factor login. */
export function assertMayUseFieldApi(session: Session) {
  if (!session.tenantId || !session.staffRole) throw new ReportError("forbidden", "Not allowed");
  if (!can(session.staffRole, "visit.perform") && !can(session.staffRole, "workOrder.view")) {
    throw new ReportError("forbidden", "Not allowed");
  }
  if (session.aal !== "aal2") throw new ReportError("forbidden", "Two-factor login is required");
}

/** Access details: only technicians (the order's own, checked by the database), at aal2. */
export function assertMayReadAccess(session: Session) {
  assertMayUseFieldApi(session);
  if (!can(session.staffRole!, "workOrder.viewAccess")) {
    throw new ReportError("forbidden", "Not allowed");
  }
}

export async function fieldCaller(request: Request): Promise<ReportCaller> {
  const caller = await signedInCaller(request);
  assertMayUseFieldApi(caller.session);
  return caller;
}

export async function accessCaller(request: Request): Promise<ReportCaller> {
  const caller = await signedInCaller(request);
  assertMayReadAccess(caller.session);
  return caller;
}

function fieldDbError(context: string, error: { code?: string | null; message: string }) {
  const code = error.code ?? "";
  if (code === "P0002" || code === "PGRST116") return new ReportError("not_found", error.message);
  if (code === "42501") return new ReportError("forbidden", error.message);
  console.error(context, code, error.message);
  return new ReportError("unavailable", "The service is unavailable");
}

const iso = (value: string | null) => (value === null ? null : new Date(value).toISOString());
const num = (value: number | string | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

/**
 * GET /api/v1/me: the caller's own profile (any signed-in user), plus the tenant's phone numbers
 * and the office location for staff ("Pozovi kancelariju", the visit order); the functions give
 * others nothing.
 */
export async function getMe(caller: ReportCaller): Promise<Me> {
  const [profile, phones, office] = await Promise.all([
    caller.supabase
      .from("profiles")
      .select("id, full_name, email, role, tenant_id, phone, app_language, push_enabled")
      .eq("id", caller.session.userId)
      .maybeSingle<{
        id: string;
        full_name: string;
        email: string | null;
        role: string | null;
        tenant_id: string | null;
        phone: string | null;
        app_language: string | null;
        push_enabled: boolean;
      }>(),
    caller.supabase.rpc("tenant_phones"),
    caller.supabase.rpc("office_location"),
  ]);
  const { data, error } = profile;
  if (error) throw fieldDbError("Own profile failed", error);
  if (phones.error) throw fieldDbError("Tenant phones failed", phones.error);
  if (office.error) throw fieldDbError("Office location failed", office.error);
  // A removed profile is hidden by RLS: the account has no access any more.
  if (!data) throw new ReportError("forbidden", "Not allowed");
  return meSchema.parse({
    id: data.id,
    fullName: data.full_name,
    email: data.email,
    role: data.role,
    tenantId: data.tenant_id,
    phone: data.phone,
    appLanguage: data.app_language,
    pushEnabled: data.push_enabled,
    // A number that no longer passes the rule (set before it existed) is shown as none.
    phones: phones.data ?? undefined,
    // Where the suggested visit order starts (staff only; others get null).
    officeLocation: office.data ?? null,
  });
}

type OrderRow = {
  id: string;
  type: string;
  status: string;
  priority: string;
  window_from: string | null;
  window_to: string | null;
  updated_at: string;
  property: {
    id: string;
    name: string;
    street: string;
    city: string;
    latitude: number | string | null;
    longitude: number | string | null;
  };
};

const summaryColumns =
  "id, type, status, priority, window_from, window_to, updated_at, property:property(id, name, street, city, latitude, longitude)";

const summary = (row: OrderRow) => ({
  id: row.id,
  type: row.type,
  status: row.status,
  priority: row.priority,
  windowFrom: iso(row.window_from),
  windowTo: iso(row.window_to),
  property: {
    id: row.property.id,
    name: row.property.name,
    street: row.property.street,
    city: row.property.city,
    latitude: num(row.property.latitude),
    longitude: num(row.property.longitude),
  },
  updatedAt: iso(row.updated_at),
});

/** The most orders one list returns; a technician has far fewer in a month. */
export const listLimit = 200;

/**
 * GET /api/v1/work-orders: the caller's assigned orders ("Moji nalozi") whose window starts in
 * the local dates from–to (both included), plus every order in progress and every overdue
 * scheduled one, so nothing open is lost.
 */
export async function listFieldOrders(
  supabase: SupabaseClient,
  userId: string,
  range: { from: string; to: string },
  /** The local date now; "overdue" means scheduled before this day, whatever the range. */
  today: string,
): Promise<FieldOrderList> {
  const start = localToUtc(range.from, "00:00", PROPERTY_TIME_ZONE);
  const end = localToUtc(addDays(range.to, 1), "00:00", PROPERTY_TIME_ZONE);
  const todayStart = localToUtc(today, "00:00", PROPERTY_TIME_ZONE);
  const { data, error } = await supabase
    .from("work_order")
    .select(summaryColumns)
    .eq("technician_id", userId)
    .is("deleted_at", null)
    .in("status", ["scheduled", "in_progress", "completed"])
    .or(
      `status.eq.in_progress,and(status.eq.scheduled,window_from.lt.${todayStart}),and(status.in.(scheduled,completed),window_from.gte.${start},window_from.lt.${end})`,
    )
    .order("window_from", { ascending: true, nullsFirst: true })
    .limit(listLimit);
  if (error) throw fieldDbError("Field order list failed", error);
  return fieldOrderListSchema.parse({
    orders: ((data ?? []) as unknown as OrderRow[]).map(summary),
  });
}

type DetailRow = Omit<OrderRow, "property"> & {
  description: string | null;
  checklist: unknown;
  property: OrderRow["property"] & {
    postal_code: string | null;
    type: string;
    features: string[] | null;
    notes: string | null;
  };
};

/** GET /api/v1/work-orders/{id}: no access details, only whether they can be requested. */
export async function getFieldOrder(
  supabase: SupabaseClient,
  id: string,
): Promise<FieldOrderDetail> {
  const { data, error } = await supabase
    .from("work_order")
    .select(
      "id, type, status, priority, window_from, window_to, updated_at, description, checklist, property:property(id, name, street, postal_code, city, latitude, longitude, type, features, notes)",
    )
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle<DetailRow>();
  if (error) throw fieldDbError("Field order failed", error);
  if (!data) throw new ReportError("not_found", "Work order not found");
  const propertyId = data.property.id;
  const [rooms, meters, access, history] = await Promise.all([
    supabase
      .from("room")
      .select("id, name")
      .eq("property_id", propertyId)
      .is("deleted_at", null)
      .order("sort_order")
      .order("name"),
    supabase
      .from("meter")
      .select("id, meter_type, label, unit, serial_number")
      .eq("property_id", propertyId)
      .eq("active", true)
      .is("deleted_at", null)
      .order("label"),
    supabase.rpc("work_order_has_access_details", { p_id: id }),
    // Earlier visits' readings are not visible to the technician through RLS; this checked
    // function gives the open order's technician the last two per meter (migration 0028).
    supabase.rpc("work_order_meter_history", { p_id: id }),
  ]);
  for (const result of [rooms, meters, access, history]) {
    if (result.error) throw fieldDbError("Field order details failed", result.error);
  }
  const { property } = data;
  const historyRows = (history.data ?? []) as {
    meter_id: string;
    value: number | string;
    read_at: string;
  }[];
  return fieldOrderDetailSchema.parse({
    ...summary(data),
    description: data.description,
    property: {
      id: property.id,
      name: property.name,
      street: property.street,
      postalCode: property.postal_code,
      city: property.city,
      latitude: num(property.latitude),
      longitude: num(property.longitude),
      type: property.type,
      features: property.features ?? [],
      notes: property.notes,
    },
    rooms: rooms.data ?? [],
    checklist: Array.isArray(data.checklist) ? data.checklist : [],
    meters: (
      (meters.data ?? []) as {
        id: string;
        meter_type: string;
        label: string;
        unit: string;
        serial_number: string | null;
      }[]
    ).map((m) => ({
      id: m.id,
      meterType: m.meter_type,
      label: m.label,
      unit: m.unit,
      serialNumber: m.serial_number,
      history: historyRows
        .filter((r) => r.meter_id === m.id)
        .slice(0, 2)
        .map((r) => ({ value: Number(r.value), readAt: r.read_at })),
    })),
    hasAccessDetails: access.data === true,
  });
}

/**
 * GET /api/v1/work-orders/{id}/access: the database checks that the caller is the technician of
 * the order and that it is open, and writes the audit entry. Not found otherwise.
 */
export async function getFieldAccess(supabase: SupabaseClient, id: string): Promise<FieldAccess> {
  const { data, error } = await supabase.rpc("work_order_access", { p_id: id });
  if (error) throw fieldDbError("Access details failed", error);
  const row = (
    (data ?? []) as {
      key_location: string | null;
      door_code: string | null;
      alarm_code: string | null;
      neighbour_name: string | null;
      neighbour_phone: string | null;
      notes: string | null;
    }[]
  )[0];
  if (!row) throw new ReportError("not_found", "No access details");
  return fieldAccessSchema.parse({
    keyLocation: row.key_location,
    doorCode: row.door_code,
    alarmCode: row.alarm_code,
    neighbourName: row.neighbour_name,
    neighbourPhone: row.neighbour_phone,
    notes: row.notes,
  });
}

/**
 * GET /api/v1/work-orders/{id}/history: the property's last 3 published visits, for the
 * technician of the open order only (public.field_recent_visits checks it). Findings and meter
 * readings only; anything else the database might add is dropped by the schema.
 */
export async function getFieldHistory(supabase: SupabaseClient, id: string): Promise<FieldHistory> {
  const { data, error } = await supabase.rpc("field_recent_visits", { p_id: id });
  if (error) throw fieldDbError("Field history failed", error);
  return fieldHistorySchema.parse({ visits: Array.isArray(data) ? data : [] });
}
