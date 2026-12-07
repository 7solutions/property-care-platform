import { z } from "zod";
import { checkbox, enumWithDefault, isoDate, optional, requiredText, text } from "./fields";

/**
 * Work orders, the schedule and checklist templates (docs/fsd.md §4, §4.1, §5 E, §8). All field
 * work is one object with different types; the status flow is in §4.
 */

export const workOrderTypes = [
  "visit",
  "intervention",
  "arrival_preparation",
  "final_cleaning",
  "seasonal",
  "sensor_installation",
  "initial_inspection",
] as const;
export type WorkOrderType = (typeof workOrderTypes)[number];

export const workOrderStatuses = [
  "draft",
  "awaiting_approval",
  "scheduled",
  "in_progress",
  "completed",
  "reviewed",
  "invoiced",
  "cancelled",
  "rejected",
] as const;
export type WorkOrderStatus = (typeof workOrderStatuses)[number];

export const workOrderPriorities = ["low", "normal", "high", "urgent"] as const;
export type WorkOrderPriority = (typeof workOrderPriorities)[number];

/** Where an order came from (§8); "office" covers phone calls and orders entered by hand. */
export const workOrderOrigins = [
  "package",
  "alarm",
  "owner",
  "finding",
  "arrival",
  "office",
] as const;
export type WorkOrderOrigin = (typeof workOrderOrigins)[number];

/**
 * §4: Draft while date or technician is missing, Scheduled once both are set. The database
 * applies the same rule (app.work_order_rules).
 */
export function planningStatus(order: {
  windowFrom: string | null;
  technicianId: string | null;
}): "draft" | "scheduled" {
  return order.windowFrom !== null && order.technicianId !== null ? "scheduled" : "draft";
}

/** The office plans drafts and scheduled orders; later statuses belong to the field app and others. */
export const canEditWorkOrder = (status: WorkOrderStatus) =>
  status === "draft" || status === "scheduled";
export const canCancelWorkOrder = (status: WorkOrderStatus) =>
  status === "draft" || status === "scheduled" || status === "awaiting_approval";
export const canRestoreWorkOrder = (status: WorkOrderStatus) => status === "cancelled";

// --- Dates and times in the properties' time zone (rule 6) ------------------------------------

const wallClock = (instant: number, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
    asUtc: Date.UTC(
      Number(get("year")),
      Number(get("month")) - 1,
      Number(get("day")),
      Number(get("hour")),
      Number(get("minute")),
      Number(get("second")),
    ),
  };
};

/** Offset of the zone from UTC at an instant, in milliseconds. */
const offsetAt = (instant: number, timeZone: string) =>
  wallClock(instant, timeZone).asUtc - Math.floor(instant / 1000) * 1000;

/** A local date and time ("2026-12-08", "08:00") in a zone, as a UTC ISO string. */
export function localToUtc(date: string, time: string, timeZone: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - offsetAt(wall, timeZone);
  // Near a daylight saving change the offset at the result may differ from the first guess.
  return new Date(wall - offsetAt(first, timeZone)).toISOString();
}

/** A UTC instant as the local date and time in a zone. */
export function utcToLocal(iso: string, timeZone: string): { date: string; time: string } {
  const { date, time } = wallClock(new Date(iso).getTime(), timeZone);
  return { date, time };
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The Monday of the week of a date. */
export function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/** Monday to Sunday of the week starting on a Monday. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** The first day of the month after a date: the month visits are generated for. */
export function nextMonthStart(date: string): string {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

const defaultFrom = "08:00";
const defaultTo = "10:00";

/**
 * The window of an order moved to another day in the schedule: the same local time of day and
 * length, or 08:00–10:00 for an order without a time.
 */
export function moveWindow(
  window: { windowFrom: string | null; windowTo: string | null },
  date: string,
  timeZone: string,
): { windowFrom: string; windowTo: string } {
  if (!window.windowFrom || !window.windowTo) {
    return {
      windowFrom: localToUtc(date, defaultFrom, timeZone),
      windowTo: localToUtc(date, defaultTo, timeZone),
    };
  }
  const length = new Date(window.windowTo).getTime() - new Date(window.windowFrom).getTime();
  const from = localToUtc(date, utcToLocal(window.windowFrom, timeZone).time, timeZone);
  return { windowFrom: from, windowTo: new Date(new Date(from).getTime() + length).toISOString() };
}

// --- Form schemas -------------------------------------------------------------------------------

const PROPERTY_ZONE = "Europe/Sarajevo";
const timeOfDay = z
  .string()
  .trim()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, { error: "invalid" });
const optionalUuid = optional(z.uuid({ error: "invalid" }));

const windowFields = {
  date: optional(isoDate),
  timeFrom: optional(timeOfDay),
  timeTo: optional(timeOfDay),
};

type WindowIn = { date: string | null; timeFrom: string | null; timeTo: string | null };

function checkWindow(value: WindowIn, ctx: z.RefinementCtx) {
  if (!value.date && (value.timeFrom || value.timeTo)) {
    ctx.addIssue({ code: "custom", path: ["date"], message: "required" });
  }
  const from = value.timeFrom ?? defaultFrom;
  const to = value.timeTo ?? (value.timeFrom ? null : defaultTo);
  // Zod still runs this check when a field failed; compare only well-formed times.
  const wellFormed = (time: unknown) =>
    typeof time === "string" && timeOfDay.safeParse(time).success;
  if (!wellFormed(from) || (to !== null && !wellFormed(to))) return;
  if (value.date && to !== null && to <= from) {
    ctx.addIssue({ code: "custom", path: ["timeTo"], message: "outOfRange" });
  }
  if (value.date && to === null) {
    ctx.addIssue({ code: "custom", path: ["timeTo"], message: "required" });
  }
}

/** The window in UTC from the form's local date and times (08:00–10:00 without times). */
function windowOut(value: WindowIn) {
  if (!value.date) return { windowFrom: null, windowTo: null };
  return {
    windowFrom: localToUtc(value.date, value.timeFrom ?? defaultFrom, PROPERTY_ZONE),
    windowTo: localToUtc(value.date, value.timeTo ?? defaultTo, PROPERTY_ZONE),
  };
}

/** A work order entered in the portal (AP-43). */
export const workOrderInputSchema = z
  .object({
    propertyId: z.uuid({ error: "invalid" }),
    type: z.enum(workOrderTypes, { error: "invalid" }),
    priority: enumWithDefault(workOrderPriorities, "normal"),
    description: optional(text(2000)),
    technicianId: optionalUuid,
    checklistTemplateId: optionalUuid,
    ...windowFields,
  })
  .superRefine(checkWindow)
  .transform((value) => ({
    propertyId: value.propertyId,
    type: value.type,
    priority: value.priority,
    description: value.description,
    ...windowOut(value),
    technicianId: value.technicianId,
    checklistTemplateId: value.checklistTemplateId,
  }));
export type WorkOrderInput = z.output<typeof workOrderInputSchema>;

/** Assigning in the schedule: technician and window; either may be cleared. */
export const assignInputSchema = z
  .object({ technicianId: optionalUuid, ...windowFields })
  .superRefine(checkWindow)
  .transform((value) => ({ technicianId: value.technicianId, ...windowOut(value) }));
export type AssignInput = z.output<typeof assignInputSchema>;

export const cancelInputSchema = z.object({ reason: requiredText(500) });

// --- Checklist templates ------------------------------------------------------------------------

export type ChecklistItem = {
  /** Stable id: answers (visit reports) refer to it. */
  id: string;
  text: string;
  photoRequired: boolean;
  /** Asked once for each room of the property. */
  perRoom: boolean;
};

export const checklistTemplateInputSchema = z.object({
  name: requiredText(120),
  workOrderType: z.enum(workOrderTypes, { error: "invalid" }),
  packageId: optionalUuid,
  active: checkbox,
});
export type ChecklistTemplateInput = z.output<typeof checklistTemplateInputSchema>;

export const maxChecklistItems = 100;
const itemText = text(200);

/**
 * The item rows of the template form (item_text_N, item_photo_N, item_room_N, item_id_N).
 * Empty rows are skipped; a new row has no id yet (the server gives it one).
 */
export function checklistItemsFromForm(
  values: Record<string, string | undefined>,
):
  | { ok: true; items: (Omit<ChecklistItem, "id"> & { id: string | null })[] }
  | { ok: false; fields: Record<string, "tooLong"> } {
  const indexes = Object.keys(values)
    .map((key) => /^item_text_([0-9]{1,3})$/.exec(key)?.[1])
    .filter((index): index is string => index !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
  const items: (Omit<ChecklistItem, "id"> & { id: string | null })[] = [];
  const fields: Record<string, "tooLong"> = {};
  for (const index of indexes) {
    const raw = (values[`item_text_${index}`] ?? "").trim();
    if (raw === "") continue;
    if (!itemText.safeParse(raw).success) {
      fields[`item_text_${index}`] = "tooLong";
      continue;
    }
    const id = z.uuid().safeParse(values[`item_id_${index}`]);
    items.push({
      id: id.success ? id.data : null,
      text: raw,
      photoRequired: values[`item_photo_${index}`] === "on",
      perRoom: values[`item_room_${index}`] === "on",
    });
  }
  if (items.length > maxChecklistItems) fields.items = "tooLong";
  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, items };
}
