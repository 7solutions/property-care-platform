"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  accessInputSchema,
  assetInputSchema,
  fieldErrors,
  propertyInputSchema,
  roomInputSchema,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import {
  accessColumnsFrom,
  assetColumnsFrom,
  listRooms,
  propertyColumnsFrom,
} from "@/lib/properties/data";
import { createClient } from "@/lib/supabase/server";

// Every action checks the session and the permission first; writes go through the user's own
// Supabase session, so RLS and the audit triggers see the real actor (rules 3 and 7).

export type PropertyErrorKey = "notAllowed" | "notFound" | "conflict" | "unavailable";

export type FormValues = Record<string, string | string[]>;

export type PropertyFormState =
  | { status: "idle" }
  | {
      status: "error";
      error?: PropertyErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: FormValues;
    };

/** For the small forms on the detail page (access, rooms, equipment). */
export type DetailActionState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | {
      status: "error";
      error?: PropertyErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values?: FormValues;
    };

const uuid = z.uuid();

function unavailable(context: string, message: string) {
  console.error(context, message);
  return "unavailable" as const;
}

/** Text fields plus the feature checkboxes (several values under one name). */
function propertyValues(formData: FormData): FormValues {
  return {
    ...formValues(formData),
    features: formData.getAll("features").filter((v): v is string => typeof v === "string"),
  };
}

function revalidateProperty(propertyId: string) {
  revalidatePath("/properties");
  revalidatePath(`/properties/${propertyId}`);
}

export async function createProperty(
  _previous: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  const values = propertyValues(formData);
  const session = await getSession();
  if (!canAct(session, "property.create") || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = propertyInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customer")
    .select("id")
    .eq("id", parsed.data.customerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!customer) return { status: "error", fields: { customerId: "invalid" }, values };

  const { data, error } = await supabase
    .from("property")
    .insert({
      tenant_id: session.tenantId,
      customer_id: parsed.data.customerId,
      ...propertyColumnsFrom(parsed.data),
    })
    .select("id")
    .single<{ id: string }>();
  if (error) {
    return { status: "error", error: unavailable("Property create failed", error.message), values };
  }

  revalidatePath("/properties");
  revalidatePath(`/customers/${parsed.data.customerId}`);
  redirect(`/properties/${data.id}`);
}

/** Saves only if nobody changed the property since the form was opened (updated_at). */
export async function updateProperty(
  _previous: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  const values = propertyValues(formData);
  const id = uuid.safeParse(values.id);
  const session = await getSession();
  if (!canAct(session, "property.update") || !id.success || !values.updatedAt) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = propertyInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("property")
    .update(propertyColumnsFrom(parsed.data))
    .eq("id", id.data)
    .eq("customer_id", parsed.data.customerId)
    .eq("updated_at", values.updatedAt as string)
    .is("deleted_at", null)
    .select("id");
  if (error) {
    return { status: "error", error: unavailable("Property update failed", error.message), values };
  }
  if (!data || data.length === 0) {
    const { data: exists } = await supabase
      .from("property")
      .select("id")
      .eq("id", id.data)
      .is("deleted_at", null)
      .maybeSingle();
    return { status: "error", error: exists ? "conflict" : "notFound", values };
  }

  revalidateProperty(id.data);
  redirect(`/properties/${id.data}`);
}

export type SimpleActionState = { status: "idle" } | { status: "error"; error: PropertyErrorKey };

/** Soft delete (admins only, §3); owners lose access in the database at once. Audited. */
export async function deleteProperty(
  _previous: SimpleActionState,
  formData: FormData,
): Promise<SimpleActionState> {
  const id = uuid.safeParse(formData.get("id"));
  const session = await getSession();
  if (!canAct(session, "property.delete") || !id.success) {
    return { status: "error", error: "notAllowed" };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("property")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id.data)
    .is("deleted_at", null)
    .select("id, customer_id");
  if (error)
    return { status: "error", error: unavailable("Property delete failed", error.message) };
  if (!data || data.length === 0) return { status: "error", error: "notFound" };

  revalidatePath("/properties");
  revalidatePath(`/customers/${(data[0] as { customer_id: string }).customer_id}`);
  redirect("/properties");
}

/**
 * Key, codes and neighbour (AP-20). Office staff only; the audit log records which fields
 * changed, never the codes (migration 0009).
 */
export async function saveAccess(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const values = formValues(formData);
  const propertyId = uuid.safeParse(values.propertyId);
  const session = await getSession();
  if (!canAct(session, "property.viewAccess") || !propertyId.success || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = accessInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const columns = accessColumnsFrom(parsed.data);
  const { data: existing } = await supabase
    .from("property_access")
    .select("id")
    .eq("property_id", propertyId.data)
    .is("deleted_at", null)
    .maybeSingle<{ id: string }>();
  const { error } = existing
    ? await supabase.from("property_access").update(columns).eq("id", existing.id)
    : await supabase
        .from("property_access")
        .insert({ tenant_id: session.tenantId, property_id: propertyId.data, ...columns });
  if (error) {
    return { status: "error", error: unavailable("Access save failed", error.message), values };
  }
  revalidatePath(`/properties/${propertyId.data}`);
  return { status: "done", at: Date.now() };
}

/** Common checks for room and equipment changes: permission, ids, an active property. */
async function propertyChange(formData: FormData, idField?: string) {
  const propertyId = uuid.safeParse(formData.get("propertyId"));
  const itemId = idField ? uuid.safeParse(formData.get(idField)) : null;
  const session = await getSession();
  if (
    !canAct(session, "property.update") ||
    !session.tenantId ||
    !propertyId.success ||
    (itemId && !itemId.success)
  ) {
    return null;
  }
  const supabase = await createClient();
  const { data: property } = await supabase
    .from("property")
    .select("id")
    .eq("id", propertyId.data)
    .is("deleted_at", null)
    .maybeSingle();
  if (!property) return null;
  return {
    tenantId: session.tenantId,
    propertyId: propertyId.data,
    itemId: itemId?.data ?? "",
    supabase,
  };
}

function rowsChanged(
  context: string,
  result: { data: unknown[] | null; error: { message: string } | null },
  values?: FormValues,
): DetailActionState | null {
  if (result.error) {
    return { status: "error", error: unavailable(context, result.error.message), values };
  }
  if (!result.data || result.data.length === 0) {
    return { status: "error", error: "notFound", values };
  }
  return null;
}

export async function addRoom(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const values = formValues(formData);
  const change = await propertyChange(formData);
  if (!change) return { status: "error", error: "notAllowed", values };
  const parsed = roomInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const rooms = await listRooms(change.propertyId);
  const sortOrder = rooms.reduce((max, room) => Math.max(max, room.sort_order), 0) + 1;
  const { error } = await change.supabase.from("room").insert({
    tenant_id: change.tenantId,
    property_id: change.propertyId,
    name: parsed.data.name,
    sort_order: sortOrder,
  });
  if (error)
    return { status: "error", error: unavailable("Room add failed", error.message), values };
  revalidatePath(`/properties/${change.propertyId}`);
  return { status: "done", at: Date.now() };
}

export async function renameRoom(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const values = formValues(formData);
  const change = await propertyChange(formData, "roomId");
  if (!change) return { status: "error", error: "notAllowed", values };
  const parsed = roomInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const result = await change.supabase
    .from("room")
    .update({ name: parsed.data.name })
    .eq("id", change.itemId)
    .eq("property_id", change.propertyId)
    .is("deleted_at", null)
    .select("id");
  const failed = rowsChanged("Room rename failed", result, values);
  if (failed) return failed;
  revalidatePath(`/properties/${change.propertyId}`);
  return { status: "done", at: Date.now() };
}

/** Moves a room one place up or down; the order is renumbered 1, 2, 3… */
export async function moveRoom(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const change = await propertyChange(formData, "roomId");
  const direction = formData.get("direction");
  if (!change || (direction !== "up" && direction !== "down")) {
    return { status: "error", error: "notAllowed" };
  }
  const rooms = await listRooms(change.propertyId);
  const index = rooms.findIndex((room) => room.id === change.itemId);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0) return { status: "error", error: "notFound" };
  if (target < 0 || target >= rooms.length) return { status: "idle" };

  const order = [...rooms];
  [order[index], order[target]] = [order[target]!, order[index]!];
  for (const [position, room] of order.entries()) {
    if (room.sort_order === position + 1) continue;
    const { error } = await change.supabase
      .from("room")
      .update({ sort_order: position + 1 })
      .eq("id", room.id);
    if (error) return { status: "error", error: unavailable("Room move failed", error.message) };
  }
  revalidatePath(`/properties/${change.propertyId}`);
  return { status: "done", at: Date.now() };
}

/** Soft delete; a completed inspection keeps the room under the name it had then. */
export async function removeRoom(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const change = await propertyChange(formData, "roomId");
  if (!change) return { status: "error", error: "notAllowed" };
  const result = await change.supabase
    .from("room")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", change.itemId)
    .eq("property_id", change.propertyId)
    .is("deleted_at", null)
    .select("id");
  const failed = rowsChanged("Room remove failed", result);
  if (failed) return failed;
  revalidatePath(`/properties/${change.propertyId}`);
  return { status: "done", at: Date.now() };
}

/** Adds equipment, or saves it when an assetId is sent (AP-22). */
export async function saveAsset(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const values = formValues(formData);
  const editing = Boolean(values.assetId);
  const change = await propertyChange(formData, editing ? "assetId" : undefined);
  if (!change) return { status: "error", error: "notAllowed", values };
  const parsed = assetInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const columns = assetColumnsFrom(parsed.data);
  if (editing) {
    const result = await change.supabase
      .from("asset")
      .update(columns)
      .eq("id", change.itemId)
      .eq("property_id", change.propertyId)
      .is("deleted_at", null)
      .select("id");
    const failed = rowsChanged("Asset update failed", result, values);
    if (failed) return failed;
  } else {
    const { error } = await change.supabase
      .from("asset")
      .insert({ tenant_id: change.tenantId, property_id: change.propertyId, ...columns });
    if (error) {
      return { status: "error", error: unavailable("Asset add failed", error.message), values };
    }
  }
  revalidatePath(`/properties/${change.propertyId}`);
  return { status: "done", at: Date.now() };
}

export async function removeAsset(
  _previous: DetailActionState,
  formData: FormData,
): Promise<DetailActionState> {
  const change = await propertyChange(formData, "assetId");
  if (!change) return { status: "error", error: "notAllowed" };
  const result = await change.supabase
    .from("asset")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", change.itemId)
    .eq("property_id", change.propertyId)
    .is("deleted_at", null)
    .select("id");
  const failed = rowsChanged("Asset remove failed", result);
  if (failed) return failed;
  revalidatePath(`/properties/${change.propertyId}`);
  return { status: "done", at: Date.now() };
}
