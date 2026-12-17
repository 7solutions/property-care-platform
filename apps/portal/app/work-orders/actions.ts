"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  PROPERTY_TIME_ZONE,
  assignInputSchema,
  cancelInputSchema,
  canCancelWorkOrder,
  canEditWorkOrder,
  canRestoreWorkOrder,
  fieldErrors,
  moveWindow,
  nextMonthStart,
  todayIn,
  workOrderInputSchema,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";
import {
  defaultTemplateId,
  getWorkOrder,
  workOrderColumnsFrom,
  type WorkOrderRow,
} from "@/lib/work-orders/data";

// Every action checks the session and the permission first. Writes go through the user's own
// Supabase session, so RLS, the work order rules (status follows the plan, technician and
// checklist checks; migration 0014) and the audit triggers see the real actor.

export type WorkOrderErrorKey =
  | "notAllowed"
  | "notFound"
  | "conflict"
  | "unavailable"
  | "locked"
  | "technician"
  | "template"
  | "statusNotAllowed"
  | "cancelledOnly";

export type FormValues = Record<string, string>;

export type WorkOrderFormState =
  | { status: "idle" }
  | {
      status: "error";
      error?: WorkOrderErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: FormValues;
    };

export type WorkOrderActionState =
  | { status: "idle" }
  | { status: "done"; count?: number; at: number }
  | { status: "error"; error?: WorkOrderErrorKey; fields?: Record<string, FieldErrorKey> };

const uuid = z.uuid();

/** The work order rules' refusals as messages. */
function errorKey(context: string, error: { code?: string; message: string }): WorkOrderErrorKey {
  const { message } = error;
  if (message.includes("active technician")) return "technician";
  if (message.includes("checklist template is not available")) return "template";
  if (message.includes("no longer be changed in the portal")) return "locked";
  if (message.includes("cancelled work order can only be restored")) return "cancelledOnly";
  if (message.includes("status change is not allowed")) return "statusNotAllowed";
  if (message.includes("row-level security") || message.includes("Only an admin")) {
    return "notAllowed";
  }
  console.error(context, message);
  return "unavailable";
}

function revalidateOrder(order: { id: string; property_id: string }) {
  revalidatePath("/work-orders");
  revalidatePath(`/work-orders/${order.id}`);
  revalidatePath("/schedule");
  revalidatePath(`/properties/${order.property_id}`);
}

/** A work order entered by the office (AP-43): origin office, the type's default checklist. */
export async function createWorkOrder(
  _previous: WorkOrderFormState,
  formData: FormData,
): Promise<WorkOrderFormState> {
  const values = formValues(formData);
  const session = await getSession();
  if (!canAct(session, "workOrder.manage") || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = workOrderInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data: property } = await supabase
    .from("property")
    .select("id")
    .eq("id", parsed.data.propertyId)
    .is("deleted_at", null)
    .maybeSingle<{ id: string }>();
  if (!property) return { status: "error", fields: { propertyId: "invalid" }, values };

  const templateId = parsed.data.checklistTemplateId ?? (await defaultTemplateId(parsed.data.type));
  const { data, error } = await supabase
    .from("work_order")
    .insert({
      tenant_id: session.tenantId,
      property_id: property.id,
      origin: "office",
      ...workOrderColumnsFrom({ ...parsed.data, checklistTemplateId: templateId }),
    })
    .select("id")
    .single<{ id: string }>();
  if (error) {
    return { status: "error", error: errorKey("Work order create failed", error), values };
  }

  revalidateOrder({ id: data.id, property_id: property.id });
  redirect(`/work-orders/${data.id}`);
}

/** Saves a draft or scheduled order, if nobody changed it since the form was opened. */
export async function updateWorkOrder(
  _previous: WorkOrderFormState,
  formData: FormData,
): Promise<WorkOrderFormState> {
  const values = formValues(formData);
  const id = uuid.safeParse(values.id);
  const session = await getSession();
  if (!canAct(session, "workOrder.manage") || !id.success || !values.updatedAt) {
    return { status: "error", error: "notAllowed", values };
  }
  const order = await getWorkOrder(id.data);
  if (!order) return { status: "error", error: "notFound", values };
  if (!canEditWorkOrder(order.status)) return { status: "error", error: "locked", values };
  const parsed = workOrderInputSchema.safeParse({ ...values, propertyId: order.property_id });
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .update(workOrderColumnsFrom(parsed.data))
    .eq("id", order.id)
    .eq("updated_at", values.updatedAt)
    .is("deleted_at", null)
    .select("id");
  if (error) return { status: "error", error: errorKey("Work order update failed", error), values };
  if (!data || data.length === 0) return { status: "error", error: "conflict", values };

  revalidateOrder(order);
  redirect(`/work-orders/${order.id}`);
}

/** Common start of the detail page's actions: permission, id, the order. */
async function orderAction(formData: FormData): Promise<WorkOrderRow | null> {
  const id = uuid.safeParse(formData.get("id"));
  const session = await getSession();
  if (!canAct(session, "workOrder.manage") || !id.success) return null;
  return getWorkOrder(id.data);
}

/** "Rasporedi": technician and window (local date and times); either may be cleared. */
export async function assignWorkOrder(
  _previous: WorkOrderActionState,
  formData: FormData,
): Promise<WorkOrderActionState> {
  const order = await orderAction(formData);
  if (!order) return { status: "error", error: "notAllowed" };
  if (!canEditWorkOrder(order.status)) return { status: "error", error: "locked" };
  const parsed = assignInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .update({
      technician_id: parsed.data.technicianId,
      window_from: parsed.data.windowFrom,
      window_to: parsed.data.windowTo,
    })
    .eq("id", order.id)
    .in("status", ["draft", "scheduled"])
    .select("id");
  if (error) return { status: "error", error: errorKey("Work order assign failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "conflict" };
  revalidateOrder(order);
  return { status: "done", at: Date.now() };
}

/**
 * "Dodijeli <tehničar>": a generated visit's suggested technician (the one of the property's
 * last visit, migration 0033) becomes its technician with one click. Only while it is still an
 * unassigned draft; the window is left as it is, so the status follows the plan as usual.
 */
export async function acceptSuggestedTechnician(
  _previous: WorkOrderActionState,
  formData: FormData,
): Promise<WorkOrderActionState> {
  const order = await orderAction(formData);
  if (!order) return { status: "error", error: "notAllowed" };
  if (order.status !== "draft" || order.technician_id || !order.suggested_technician_id) {
    return { status: "error", error: "conflict" };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .update({ technician_id: order.suggested_technician_id })
    .eq("id", order.id)
    .eq("status", "draft")
    .is("technician_id", null)
    .select("id");
  if (error) return { status: "error", error: errorKey("Suggested technician failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "conflict" };
  revalidateOrder(order);
  return { status: "done", at: Date.now() };
}

/**
 * Drag and drop in the schedule: the order goes to a technician and day, keeping its local
 * time of day and length (08:00–10:00 if it had no time).
 */
export async function moveWorkOrder(
  _previous: WorkOrderActionState,
  formData: FormData,
): Promise<WorkOrderActionState> {
  const order = await orderAction(formData);
  if (!order) return { status: "error", error: "notAllowed" };
  if (!canEditWorkOrder(order.status)) return { status: "error", error: "locked" };
  const technician = uuid.safeParse(formData.get("technicianId"));
  const date = z.iso.date().safeParse(formData.get("date"));
  if (!technician.success || !date.success) return { status: "error", error: "unavailable" };

  const window = moveWindow(
    { windowFrom: order.window_from, windowTo: order.window_to },
    date.data,
    PROPERTY_TIME_ZONE,
  );
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .update({
      technician_id: technician.data,
      window_from: window.windowFrom,
      window_to: window.windowTo,
    })
    .eq("id", order.id)
    .in("status", ["draft", "scheduled"])
    .select("id");
  if (error) return { status: "error", error: errorKey("Work order move failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "conflict" };
  revalidateOrder(order);
  return { status: "done", at: Date.now() };
}

export async function cancelWorkOrder(
  _previous: WorkOrderActionState,
  formData: FormData,
): Promise<WorkOrderActionState> {
  const order = await orderAction(formData);
  if (!order) return { status: "error", error: "notAllowed" };
  if (!canCancelWorkOrder(order.status)) return { status: "error", error: "locked" };
  const parsed = cancelInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .update({ status: "cancelled", cancel_reason: parsed.data.reason })
    .eq("id", order.id)
    .eq("status", order.status)
    .select("id");
  if (error) return { status: "error", error: errorKey("Work order cancel failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "conflict" };
  revalidateOrder(order);
  return { status: "done", at: Date.now() };
}

/** Back to draft; the database makes it scheduled if it still has a window and technician. */
export async function restoreWorkOrder(
  _previous: WorkOrderActionState,
  formData: FormData,
): Promise<WorkOrderActionState> {
  const order = await orderAction(formData);
  if (!order) return { status: "error", error: "notAllowed" };
  if (!canRestoreWorkOrder(order.status)) return { status: "error", error: "conflict" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .update({ status: "draft" })
    .eq("id", order.id)
    .eq("status", "cancelled")
    .select("id");
  if (error) return { status: "error", error: errorKey("Work order restore failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "conflict" };
  revalidateOrder(order);
  return { status: "done", at: Date.now() };
}

/** "Generiši posjete": next month's package visits as drafts (AP-40); safe to repeat. */
export async function generateVisits(
  _previous: WorkOrderActionState,
  _formData: FormData,
): Promise<WorkOrderActionState> {
  const session = await getSession();
  if (!canAct(session, "workOrder.manage")) return { status: "error", error: "notAllowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("generate_monthly_visits", {
    p_month: nextMonthStart(todayIn(PROPERTY_TIME_ZONE)),
  });
  if (error) {
    if (error.message.includes("Only office staff")) {
      return { status: "error", error: "notAllowed" };
    }
    console.error("Visit generation failed", error.message);
    return { status: "error", error: "unavailable" };
  }
  revalidatePath("/schedule");
  revalidatePath("/work-orders");
  return { status: "done", count: Number(data ?? 0), at: Date.now() };
}
