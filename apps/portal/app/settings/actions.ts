"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  areaInputSchema,
  catalogItemInputSchema,
  fieldErrors,
  packageInputSchema,
  servicePricesFromForm,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import {
  catalogItemColumnsFrom,
  getCatalogItem,
  listAreas,
  packageColumnsFrom,
} from "@/lib/catalog/data";
import { formValues } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";

// Packages, areas and the price list: admins only (package.manage, priceList.manage). Writes go
// through the user's own session, so RLS refuses anyone else and the audit triggers record the
// admin (price, currency, active and deletion; migration 0011). Existing contracts keep the
// package terms they copied when they were made.

export type SettingsErrorKey = "notAllowed" | "notFound" | "conflict" | "unavailable" | "nameTaken";

export type SettingsFormState =
  | { status: "idle" }
  | {
      status: "error";
      error?: SettingsErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: Record<string, string>;
    };

export type AreaFormState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | {
      status: "error";
      error?: SettingsErrorKey | "areaTaken";
      fields?: Record<string, FieldErrorKey>;
      values: Record<string, string>;
    };

const uuid = z.uuid();

function failed(context: string, error: { code?: string; message: string }) {
  if (error.code === "23505") return "nameTaken" as const;
  console.error(context, error.message);
  return "unavailable" as const;
}

/** A new package, or changes to one (with the form's updated_at, so no edit is lost). */
export async function savePackage(
  _previous: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const values = formValues(formData);
  const session = await getSession();
  const editing = Boolean(values.id);
  const id = uuid.safeParse(values.id);
  if (!canAct(session, "package.manage") || !session.tenantId || (editing && !id.success)) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = packageInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const columns = packageColumnsFrom(parsed.data);
  if (editing && id.success) {
    const { data, error } = await supabase
      .from("package")
      .update(columns)
      .eq("id", id.data)
      .eq("updated_at", values.updatedAt ?? "")
      .is("deleted_at", null)
      .select("id");
    if (error) return { status: "error", error: failed("Package update failed", error), values };
    if (!data || data.length === 0) return { status: "error", error: "conflict", values };
  } else {
    const { data: last } = await supabase
      .from("package")
      .select("sort_order")
      .is("deleted_at", null)
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle<{ sort_order: number }>();
    const { error } = await supabase
      .from("package")
      .insert({ tenant_id: session.tenantId, ...columns, sort_order: (last?.sort_order ?? 0) + 1 });
    if (error) return { status: "error", error: failed("Package create failed", error), values };
  }

  revalidatePath("/settings/packages");
  redirect("/settings/packages");
}

/** A new service area (AP-03); it appears in the property form and the price list. */
export async function addArea(
  _previous: AreaFormState,
  formData: FormData,
): Promise<AreaFormState> {
  const values = formValues(formData);
  const session = await getSession();
  if (!canAct(session, "priceList.manage") || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = areaInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const areas = await listAreas();
  const sortOrder = areas.reduce((max, area) => Math.max(max, area.sort_order), 0) + 1;
  const supabase = await createClient();
  const { error } = await supabase
    .from("area")
    .insert({ tenant_id: session.tenantId, name: parsed.data.name, sort_order: sortOrder });
  if (error) {
    const key = failed("Area create failed", error);
    return { status: "error", error: key === "nameTaken" ? "areaTaken" : key, values };
  }
  revalidatePath("/settings/price-list");
  return { status: "done", at: Date.now() };
}

/**
 * A service of the price list with its price per area: an empty field removes the price
 * (soft delete, audited); a new value adds or changes it.
 */
export async function saveCatalogItem(
  _previous: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const values = formValues(formData);
  const session = await getSession();
  const editing = Boolean(values.id);
  const id = uuid.safeParse(values.id);
  if (!canAct(session, "priceList.manage") || !session.tenantId || (editing && !id.success)) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = catalogItemInputSchema.safeParse(values);
  const areas = await listAreas();
  const prices = servicePricesFromForm(
    values,
    areas.map((area) => area.id),
  );
  if (!parsed.success || !prices.ok) {
    return {
      status: "error",
      fields: {
        ...(parsed.success ? {} : fieldErrors(parsed.error)),
        ...(prices.ok ? {} : prices.fields),
      },
      values,
    };
  }

  const supabase = await createClient();
  const columns = catalogItemColumnsFrom(parsed.data);
  let itemId: string;
  let existing: { id: string; area_id: string; price_cents: number }[] = [];
  if (editing && id.success) {
    const item = await getCatalogItem(id.data);
    if (!item) return { status: "error", error: "notFound", values };
    existing = item.prices;
    const { data, error } = await supabase
      .from("service_catalog_item")
      .update(columns)
      .eq("id", id.data)
      .eq("updated_at", values.updatedAt ?? "")
      .is("deleted_at", null)
      .select("id");
    if (error) return { status: "error", error: failed("Service update failed", error), values };
    if (!data || data.length === 0) return { status: "error", error: "conflict", values };
    itemId = id.data;
  } else {
    const { data: last } = await supabase
      .from("service_catalog_item")
      .select("sort_order")
      .is("deleted_at", null)
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle<{ sort_order: number }>();
    const { data, error } = await supabase
      .from("service_catalog_item")
      .insert({ tenant_id: session.tenantId, ...columns, sort_order: (last?.sort_order ?? 0) + 1 })
      .select("id")
      .single<{ id: string }>();
    if (error) return { status: "error", error: failed("Service create failed", error), values };
    itemId = data.id;
  }

  for (const area of areas) {
    const error = await savePrice(supabase, {
      tenantId: session.tenantId,
      itemId,
      areaId: area.id,
      price: prices.prices[area.id] ?? null,
      current: existing.find((row) => row.area_id === area.id),
    });
    if (error)
      return { status: "error", error: failed("Service price save failed", error), values };
  }

  revalidatePath("/settings/price-list");
  redirect("/settings/price-list");
}

/** Adds, changes or removes (soft delete) one area's price; nothing when it is unchanged. */
async function savePrice(
  supabase: Awaited<ReturnType<typeof createClient>>,
  {
    tenantId,
    itemId,
    areaId,
    price,
    current,
  }: {
    tenantId: string;
    itemId: string;
    areaId: string;
    price: number | null;
    current: { id: string; price_cents: number } | undefined;
  },
): Promise<{ code?: string; message: string } | null> {
  if (current && price === null) {
    const { error } = await supabase
      .from("service_price")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", current.id);
    return error;
  }
  if (current && price !== null && price !== current.price_cents) {
    const { error } = await supabase
      .from("service_price")
      .update({ price_cents: price })
      .eq("id", current.id);
    return error;
  }
  if (!current && price !== null) {
    const { error } = await supabase.from("service_price").insert({
      tenant_id: tenantId,
      item_id: itemId,
      area_id: areaId,
      price_cents: price,
      currency: "EUR",
    });
    return error;
  }
  return null;
}
