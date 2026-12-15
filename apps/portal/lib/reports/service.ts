import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  photoContentTypes,
  photoMaxBytes,
  type AnswerResult,
  type ChecklistItem,
  type FindingUrgency,
  type MeterType,
  type MeterUnit,
  type MeterWarning,
  type ReportEntryChannel,
  type WorkOrderPriority,
  type WorkOrderStatus,
  type WorkOrderType,
  type answersBodySchema,
  type meterReadingsBodySchema,
  type photoConfirmBodySchema,
  type startBodySchema,
  type uploadBodySchema,
  type urgentCallBodySchema,
  urgentCallResultSchema,
} from "@pcp/shared";
import type { z } from "zod";
import type { Session } from "@/lib/auth/access";
import { photoViewSeconds } from "@/lib/properties/photos";
import { ReportError, fromDbError } from "./errors";
import { workOrderPhotoPath } from "./paths";
import { reportStorage, type ReportStorage } from "./storage";

// The visit report service (docs/fsd.md §4.1 steps 4–6, AP-44/AP-45): one implementation for
// the REST API (/api/v1, used by the field app later) and the portal's server actions. Every
// database read and write goes through `supabase`, the caller's own client (user token or
// session cookie), so RLS and the report functions of migration 0016 decide. Never the service
// role: the only exception is Storage, behind lib/reports/storage.ts.
//
// Every write returns the whole report, so a repeated call (the field app retries) gets the
// same success response as the first one, with the current state.

export type ReportCaller = {
  supabase: SupabaseClient;
  session: Session;
  storage?: ReportStorage;
};

export type Report = {
  workOrder: {
    id: string;
    propertyId: string;
    type: WorkOrderType;
    status: WorkOrderStatus;
    windowFrom: string | null;
    windowTo: string | null;
    technicianId: string | null;
    performedBy: string | null;
    enteredBy: string | null;
    enteredVia: ReportEntryChannel | null;
    startedAt: string | null;
    finishedAt: string | null;
    timeSpentMinutes: number | null;
    ownerNote: string | null;
    publishedAt: string | null;
    publishedBy: string | null;
    reopenReason: string | null;
    updatedAt: string;
    checklist: ChecklistItem[];
  };
  property: { id: string; name: string; city: string | null } | null;
  rooms: { id: string; name: string }[];
  meters: { id: string; meterType: MeterType; label: string; unit: MeterUnit; active: boolean }[];
  answers: {
    id: string;
    itemId: string;
    roomId: string | null;
    result: AnswerResult;
    note: string | null;
    urgency: FindingUrgency | null;
    resolvedOnSite: boolean;
    findingWorkOrderId: string | null;
  }[];
  photos: {
    id: string;
    roomId: string | null;
    answerId: string | null;
    takenAt: string | null;
    createdAt: string;
    url: string | null;
  }[];
  readings: {
    id: string;
    meterId: string;
    value: number;
    photoId: string | null;
    readAt: string;
    warning: MeterWarning | null;
  }[];
  /** Proposed interventions created from this report's issues. */
  findings: {
    id: string;
    status: WorkOrderStatus;
    priority: WorkOrderPriority;
    description: string | null;
  }[];
};

type OrderRow = {
  id: string;
  property_id: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  window_from: string | null;
  window_to: string | null;
  technician_id: string | null;
  performed_by: string | null;
  entered_by: string | null;
  entered_via: ReportEntryChannel | null;
  started_at: string | null;
  finished_at: string | null;
  time_spent_minutes: number | null;
  owner_note: string | null;
  published_at: string | null;
  published_by: string | null;
  reopen_reason: string | null;
  updated_at: string;
  checklist: ChecklistItem[];
  property: { id: string; name: string; city: string | null } | null;
};

const orderColumns =
  "id, property_id, type, status, window_from, window_to, technician_id, performed_by, entered_by, entered_via, started_at, finished_at, time_spent_minutes, owner_note, published_at, published_by, reopen_reason, updated_at, checklist, property:property(id, name, city)";

/** The work order as the caller sees it (RLS), or 404. */
async function readOrder(supabase: SupabaseClient, id: string): Promise<OrderRow> {
  const { data, error } = await supabase
    .from("work_order")
    .select(orderColumns)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle<OrderRow>();
  if (error) throw fromDbError("Report order read failed", error);
  if (!data) throw new ReportError("not_found", "Work order not found");
  return data;
}

function rowsOf<T>(
  context: string,
  result: { data: unknown; error: { message: string; code?: string } | null },
): T[] {
  if (result.error) throw fromDbError(context, result.error);
  return (result.data ?? []) as T[];
}

/** GET /work-orders/{id}/report: the order, its checklist, rooms, meters and what is entered. */
export async function getReport(caller: ReportCaller, id: string): Promise<Report> {
  const { supabase } = caller;
  const order = await readOrder(supabase, id);
  const [rooms, meters, answers, photos, readings, findings] = await Promise.all([
    supabase
      .from("room")
      .select("id, name")
      .eq("property_id", order.property_id)
      .is("deleted_at", null)
      .order("sort_order")
      .order("name"),
    supabase
      .from("meter")
      .select("id, meter_type, label, unit, active")
      .eq("property_id", order.property_id)
      .is("deleted_at", null)
      .order("label"),
    supabase
      .from("checklist_answer")
      .select(
        "id, item_id, room_id, result, note, urgency, resolved_on_site, finding_work_order_id",
      )
      .eq("work_order_id", id)
      .is("deleted_at", null)
      .order("created_at")
      .order("id"),
    supabase
      .from("photo")
      .select("id, room_id, answer_id, taken_at, created_at, storage_path")
      .eq("work_order_id", id)
      .is("deleted_at", null)
      .order("created_at")
      .order("id"),
    supabase
      .from("meter_reading")
      .select("id, meter_id, value, photo_id, read_at, warning")
      .eq("work_order_id", id)
      .is("deleted_at", null)
      .order("created_at")
      .order("id"),
    supabase
      .from("work_order")
      .select("id, status, priority, description")
      .eq("parent_id", id)
      .is("deleted_at", null)
      .order("created_at")
      .order("id"),
  ]);

  type PhotoRow = {
    id: string;
    room_id: string | null;
    answer_id: string | null;
    taken_at: string | null;
    created_at: string;
    storage_path: string;
  };
  const photoRows = rowsOf<PhotoRow>("Report photos failed", photos);
  const urls = await (caller.storage ?? reportStorage()).viewUrls(
    caller.supabase,
    photoRows.map((photo) => photo.storage_path),
    photoViewSeconds,
  );

  return {
    workOrder: {
      id: order.id,
      propertyId: order.property_id,
      type: order.type,
      status: order.status,
      windowFrom: order.window_from,
      windowTo: order.window_to,
      technicianId: order.technician_id,
      performedBy: order.performed_by,
      enteredBy: order.entered_by,
      enteredVia: order.entered_via,
      startedAt: order.started_at,
      finishedAt: order.finished_at,
      timeSpentMinutes: order.time_spent_minutes,
      ownerNote: order.owner_note,
      publishedAt: order.published_at,
      publishedBy: order.published_by,
      reopenReason: order.reopen_reason,
      updatedAt: order.updated_at,
      checklist: order.checklist ?? [],
    },
    property: order.property,
    rooms: rowsOf<{ id: string; name: string }>("Report rooms failed", rooms),
    meters: rowsOf<{
      id: string;
      meter_type: MeterType;
      label: string;
      unit: MeterUnit;
      active: boolean;
    }>("Report meters failed", meters).map((m) => ({
      id: m.id,
      meterType: m.meter_type,
      label: m.label,
      unit: m.unit,
      active: m.active,
    })),
    answers: rowsOf<{
      id: string;
      item_id: string;
      room_id: string | null;
      result: AnswerResult;
      note: string | null;
      urgency: FindingUrgency | null;
      resolved_on_site: boolean;
      finding_work_order_id: string | null;
    }>("Report answers failed", answers).map((a) => ({
      id: a.id,
      itemId: a.item_id,
      roomId: a.room_id,
      result: a.result,
      note: a.note,
      urgency: a.urgency,
      resolvedOnSite: a.resolved_on_site,
      findingWorkOrderId: a.finding_work_order_id,
    })),
    photos: photoRows.map((p) => ({
      id: p.id,
      roomId: p.room_id,
      answerId: p.answer_id,
      takenAt: p.taken_at,
      createdAt: p.created_at,
      url: urls.get(p.storage_path) ?? null,
    })),
    readings: rowsOf<{
      id: string;
      meter_id: string;
      value: string | number;
      photo_id: string | null;
      read_at: string;
      warning: MeterWarning | null;
    }>("Report readings failed", readings).map((r) => ({
      id: r.id,
      meterId: r.meter_id,
      value: Number(r.value),
      photoId: r.photo_id,
      readAt: r.read_at,
      warning: r.warning,
    })),
    findings: rowsOf<Report["findings"][number]>("Report findings failed", findings),
  };
}

async function rpc(caller: ReportCaller, fn: string, args: Record<string, unknown>) {
  const { error } = await caller.supabase.rpc(fn, args);
  if (error) throw fromDbError(`Report step ${fn} failed`, error);
}

type Body<T extends z.ZodType> = z.output<T>;

/** POST /start: scheduled → in progress (office names the technician; the app sends GPS). */
export async function startReport(
  caller: ReportCaller,
  id: string,
  body: Body<typeof startBodySchema>,
) {
  await rpc(caller, "start_work_order", {
    p_id: id,
    p_performed_by: body.performedBy,
    p_latitude: body.latitude,
    p_longitude: body.longitude,
  });
  return getReport(caller, id);
}

/** PUT /answers: a batch of answers, keyed by item and room (safe to repeat). */
export async function saveAnswers(
  caller: ReportCaller,
  id: string,
  body: Body<typeof answersBodySchema>,
) {
  await rpc(caller, "save_checklist_answers", { p_id: id, p_answers: body.answers });
  return getReport(caller, id);
}

/** PUT /meter-readings: readings keyed by the client's id (safe to repeat). */
export async function saveReadings(
  caller: ReportCaller,
  id: string,
  body: Body<typeof meterReadingsBodySchema>,
) {
  await rpc(caller, "save_meter_readings", { p_id: id, p_readings: body.readings });
  return getReport(caller, id);
}

/**
 * POST /submit. With "publish clean reports at once" (AP-45) the order goes straight to reviewed,
 * which a technician no longer reads: the submit succeeded, so the answer is the order's state
 * rather than a 404 (the field app would take that for a reassigned order).
 */
export async function submitReport(
  caller: ReportCaller,
  id: string,
  timeSpentMinutes: number,
): Promise<Report | { workOrder: { id: string; status: "reviewed" | "invoiced" } }> {
  const { data, error } = await caller.supabase.rpc("submit_work_order", {
    p_id: id,
    p_time_spent_minutes: timeSpentMinutes,
  });
  if (error) throw fromDbError("Report step submit_work_order failed", error);
  try {
    return await getReport(caller, id);
  } catch (failure) {
    const published = data === "reviewed" || data === "invoiced";
    if (published && failure instanceof ReportError && failure.code === "not_found") {
      return { workOrder: { id, status: data } };
    }
    throw failure;
  }
}

/**
 * DELETE /photos/{photoId}: a wrong photo removed before submit (field app PR 3a). The database
 * checks the order (in progress), that a technician removes only their own photo, removes it
 * softly, clears it from a meter reading (submit then asks for a new one) and audits it. The
 * Storage object stays until the scheduled jobs module removes the objects of removed photos.
 * Removing again returns the report.
 */
export async function removePhoto(caller: ReportCaller, id: string, photoId: string) {
  await rpc(caller, "remove_work_order_photo", { p_id: id, p_photo_id: photoId });
  return getReport(caller, id);
}

/**
 * POST /urgent-call: the technician tapped "Pozovi kancelariju" in the prompt after an urgent
 * finding (FA-32). Stored on the finding's alert (public.record_urgent_call: the order's own
 * technician while it is open; the first tap counts; audited). Null when the finding has no
 * alert, e.g. it is no longer urgent. Safe to repeat.
 */
export async function recordUrgentCall(
  caller: ReportCaller,
  id: string,
  body: Body<typeof urgentCallBodySchema>,
) {
  const { data, error } = await caller.supabase.rpc("record_urgent_call", {
    p_id: id,
    p_item_id: body.itemId,
    p_room_id: body.roomId,
    p_called_at: body.calledAt,
  });
  if (error) throw fromDbError("Report step record_urgent_call failed", error);
  return urgentCallResultSchema.parse({
    calledOfficeAt: data === null ? null : new Date(data as string).toISOString(),
  });
}

/** PUT /owner-note: office staff, until published. */
export async function saveOwnerNote(caller: ReportCaller, id: string, ownerNote: string | null) {
  await rpc(caller, "save_report_note", { p_id: id, p_note: ownerNote ?? "" });
  return getReport(caller, id);
}

/** POST /publish: "Objavi izvještaj vlasniku" (completed → reviewed). */
export async function publishReport(
  caller: ReportCaller,
  id: string,
  ownerNote: string | null | undefined,
) {
  await rpc(caller, "publish_work_order_report", {
    p_id: id,
    p_owner_note: ownerNote === undefined ? null : (ownerNote ?? ""),
  });
  return getReport(caller, id);
}

/** POST /reopen: back to in progress for correction, with a reason. */
export async function reopenReport(caller: ReportCaller, id: string, reason: string) {
  await rpc(caller, "reopen_work_order", { p_id: id, p_reason: reason });
  return getReport(caller, id);
}

export type UploadTicket = {
  photoId: string;
  workOrderId: string;
  /** Null once the photo is confirmed: a confirmed photo is never overwritten. */
  signedUrl: string | null;
  confirmed: boolean;
  maxBytes: number;
  contentType: string;
};

/** An order the caller may add photos to: visible through RLS and in progress. */
async function orderForPhotos(caller: ReportCaller, id: string) {
  const order = await readOrder(caller.supabase, id);
  if (order.status !== "in_progress") {
    throw new ReportError("conflict", "The work order is not in progress");
  }
  if (!caller.session.tenantId) throw new ReportError("forbidden", "No tenant");
  return {
    order,
    path: (photoId: string) =>
      workOrderPhotoPath({
        tenantId: caller.session.tenantId!,
        propertyId: order.property_id,
        workOrderId: order.id,
        photoId,
      }),
  };
}

async function existingPhoto(caller: ReportCaller, photoId: string) {
  const { data, error } = await caller.supabase
    .from("photo")
    .select("id, work_order_id")
    .eq("id", photoId)
    .maybeSingle<{ id: string; work_order_id: string | null }>();
  if (error) throw fromDbError("Photo read failed", error);
  return data;
}

/**
 * POST /uploads, step 1 of a photo: a signed upload URL for the path the server builds. The
 * photo id is the client's, so asking again gives a URL for the same photo; once confirmed, no
 * URL is given (confirmed: true).
 */
export async function requestUpload(
  caller: ReportCaller,
  body: Body<typeof uploadBodySchema>,
): Promise<UploadTicket> {
  const { order, path } = await orderForPhotos(caller, body.workOrderId);
  const ticket = {
    photoId: body.photoId,
    workOrderId: order.id,
    maxBytes: photoMaxBytes,
    contentType: photoContentTypes[0],
  };
  const existing = await existingPhoto(caller, body.photoId);
  if (existing) {
    if (existing.work_order_id !== order.id)
      throw new ReportError("conflict", "The photo id is taken");
    return { ...ticket, signedUrl: null, confirmed: true };
  }
  const signed = await (caller.storage ?? reportStorage()).createSignedUploadUrl(
    path(body.photoId),
  );
  if (!signed) throw new ReportError("unavailable", "The upload could not be prepared");
  return { ...ticket, signedUrl: signed.signedUrl, confirmed: false };
}

/**
 * POST /work-orders/{id}/photos, step 2: the object must be at the server-built path with an
 * allowed type and size; then the row is written with the caller's token (the database checks
 * the order's status, the answer's order, and takes over the answer's room). A rejected object
 * is removed. Confirming again returns the report.
 */
export async function confirmPhoto(
  caller: ReportCaller,
  id: string,
  body: Body<typeof photoConfirmBodySchema>,
) {
  const existing = await existingPhoto(caller, body.photoId);
  if (existing) {
    if (existing.work_order_id !== id) throw new ReportError("conflict", "The photo id is taken");
    return getReport(caller, id);
  }
  const { order, path } = await orderForPhotos(caller, id);
  // The field app names the answer by item and room; the database checks both against the
  // order and returns the answer (migration 0028), before Storage is touched.
  let answerId = body.answerId;
  if (body.itemId !== null) {
    const { data, error } = await caller.supabase.rpc("work_order_photo_answer", {
      p_id: order.id,
      p_item_id: body.itemId,
      p_room_id: body.roomId,
    });
    if (error) throw fromDbError("Photo answer lookup failed", error);
    answerId = data as string;
  }
  const storage = caller.storage ?? reportStorage();
  const objectPath = path(body.photoId);
  const object = await storage.info(objectPath);
  if (!object) throw new ReportError("upload_failed", "The photo was not uploaded");
  if (
    object.size <= 0 ||
    object.size > photoMaxBytes ||
    !(photoContentTypes as readonly string[]).includes(object.contentType)
  ) {
    await storage.remove(objectPath);
    throw new ReportError("upload_failed", "The photo is too large or not a JPEG");
  }
  const { error } = await caller.supabase.from("photo").insert({
    id: body.photoId,
    tenant_id: caller.session.tenantId,
    property_id: order.property_id,
    work_order_id: order.id,
    answer_id: answerId,
    room_id: body.roomId,
    storage_path: objectPath,
    content_type: object.contentType,
    size_bytes: object.size,
    taken_at: body.takenAt,
    latitude: body.latitude,
    longitude: body.longitude,
  });
  if (error) {
    // 23505: confirmed meanwhile by a parallel retry; the object stays.
    if (error.code !== "23505") {
      await storage.remove(objectPath);
      throw fromDbError("Photo save failed", error);
    }
  }
  return getReport(caller, id);
}
