import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  can,
  geoPointSchema,
  gpsInputSchema,
  phoneNumberSchema,
  tenantPhonesSchema,
  type GeoPoint,
  type TenantPhones,
} from "@pcp/shared";
import { z } from "zod";
import type { Session } from "@/lib/auth/access";
import { signedInCaller } from "@/lib/reports/api";
import { ReportError } from "@/lib/reports/errors";
import type { ReportCaller } from "@/lib/reports/service";

// The office's side of field app PR 4 (decided 2026-12-15). Urgent findings (FA-32): a
// technician's "Hitno" raises an alert (trigger in migration 0032); the office sees the open ones
// on the dashboard and in a banner on every page (polled every 30 s until notifications exist)
// and takes one over with "Preuzeto". The office phone the app calls is a tenant setting that only
// an admin changes. Every write goes through a checked, audited database function.

/** Admins and dispatchers, with two-factor login. */
export function assertOffice(session: Session) {
  if (!session.tenantId || !session.staffRole || !can(session.staffRole, "workOrder.view")) {
    throw new ReportError("forbidden", "Not allowed");
  }
  if (session.aal !== "aal2") throw new ReportError("forbidden", "Two-factor login is required");
}

export async function officeCaller(request: Request): Promise<ReportCaller> {
  const caller = await signedInCaller(request);
  assertOffice(caller.session);
  return caller;
}

function dbError(context: string, error: { code?: string | null; message: string }) {
  const code = error.code ?? "";
  if (code === "P0002") return new ReportError("not_found", error.message);
  if (code === "42501") return new ReportError("forbidden", error.message);
  console.error(context, code, error.message);
  return new ReportError("unavailable", "The service is unavailable");
}

export type OpenAlert = {
  id: string;
  raisedAt: string;
  calledOfficeAt: string | null;
  workOrderId: string;
  propertyName: string;
  city: string;
  itemLabel: string | null;
  roomName: string | null;
  note: string | null;
  technicianName: string | null;
};

type AlertRow = {
  id: string;
  raised_at: string;
  called_office_at: string | null;
  work_order: {
    id: string;
    checklist: { id: string; text: string }[] | null;
    property: { name: string; city: string };
  };
  answer: { item_id: string; note: string | null; room: { name: string } | null };
  raiser: { full_name: string } | null;
};

/** The most open alerts one read returns; more would mean nobody takes them over. */
export const openAlertLimit = 50;

const iso = (value: string) => new Date(value).toISOString();

/** Urgent findings not yet taken over, newest first. RLS: office staff of the tenant only. */
export async function listOpenAlerts(supabase: SupabaseClient): Promise<OpenAlert[]> {
  const { data, error } = await supabase
    .from("field_alert")
    .select(
      "id, raised_at, called_office_at, work_order:work_order!field_alert_work_order_fk(id, checklist, property:property(name, city)), answer:checklist_answer!field_alert_answer_fk(item_id, note, room:room!checklist_answer_room_fk(name)), raiser:profiles!field_alert_raised_by_fk(full_name)",
    )
    .is("acknowledged_at", null)
    .is("deleted_at", null)
    .order("raised_at", { ascending: false })
    .limit(openAlertLimit);
  if (error) throw dbError("Open alerts failed", error);
  return ((data ?? []) as unknown as AlertRow[]).map((row) => ({
    id: row.id,
    raisedAt: iso(row.raised_at),
    calledOfficeAt: row.called_office_at === null ? null : iso(row.called_office_at),
    workOrderId: row.work_order.id,
    propertyName: row.work_order.property.name,
    city: row.work_order.property.city,
    itemLabel:
      (row.work_order.checklist ?? []).find((item) => item.id === row.answer.item_id)?.text ?? null,
    roomName: row.answer.room?.name ?? null,
    note: row.answer.note,
    technicianName: row.raiser?.full_name ?? null,
  }));
}

const uuid = z.uuid();

/** "Preuzeto": the first one counts; audited (public.acknowledge_field_alert). */
export async function acknowledgeAlert(supabase: SupabaseClient, id: string): Promise<void> {
  if (!uuid.safeParse(id).success) throw new ReportError("not_found", "Alert not found");
  const { error } = await supabase.rpc("acknowledge_field_alert", { p_alert_id: id });
  if (error) throw dbError("Acknowledge alert failed", error);
}

/** The tenant's phone numbers; a stored number that no longer passes the rule reads as none. */
export async function readTenantPhones(supabase: SupabaseClient): Promise<TenantPhones> {
  const { data, error } = await supabase.rpc("tenant_phones");
  if (error) throw dbError("Tenant phones failed", error);
  return tenantPhonesSchema.parse(data ?? {});
}

export type SettingSaveResult =
  { status: "done" } | { status: "error"; error: "invalid" | "notAllowed" | "unavailable" };

/** Sets (or, when empty, clears) the office phone; admins only (public.set_tenant_phone). */
export async function saveOfficePhone(
  supabase: SupabaseClient,
  raw: string,
): Promise<SettingSaveResult> {
  const trimmed = raw.trim();
  let phone: string | null = null;
  if (trimmed !== "") {
    const parsed = phoneNumberSchema.safeParse(trimmed);
    if (!parsed.success) return { status: "error", error: "invalid" };
    phone = parsed.data;
  }
  const { error } = await supabase.rpc("set_tenant_phone", { p_kind: "office", p_phone: phone });
  if (!error) return { status: "done" };
  if (error.code === "42501") return { status: "error", error: "notAllowed" };
  if (error.code === "22023") return { status: "error", error: "invalid" };
  console.error("Office phone failed", error.code, error.message);
  return { status: "error", error: "unavailable" };
}

/**
 * The office location (migration 0036), where the suggested visit order starts; null when not
 * set or when the stored value no longer passes the rule.
 */
export async function readOfficeLocation(supabase: SupabaseClient): Promise<GeoPoint | null> {
  const { data, error } = await supabase.rpc("office_location");
  if (error) throw dbError("Office location failed", error);
  const parsed = geoPointSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/**
 * Sets (or, when empty, clears) the office location from "lat, lng" as copied from a map;
 * admins only (public.set_office_location checks and audits).
 */
export async function saveOfficeLocation(
  supabase: SupabaseClient,
  raw: string,
): Promise<SettingSaveResult> {
  const parsed = gpsInputSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", error: "invalid" };
  const { error } = await supabase.rpc("set_office_location", {
    p_latitude: parsed.data?.latitude ?? null,
    p_longitude: parsed.data?.longitude ?? null,
  });
  if (!error) return { status: "done" };
  if (error.code === "42501") return { status: "error", error: "notAllowed" };
  if (error.code === "22023") return { status: "error", error: "invalid" };
  console.error("Office location failed", error.code, error.message);
  return { status: "error", error: "unavailable" };
}
