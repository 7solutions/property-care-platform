"use server";

import { revalidatePath } from "next/cache";
import { fieldErrors, meterInputSchema, type FieldErrorKey } from "@pcp/shared";
import { z } from "zod";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";

// Meters of a property (decided 2026-12-07): office staff add and edit them; readings at visits
// refer to them. Written with the user's session: RLS (office only) and the audit trigger of
// migration 0016 apply.

export type MeterErrorKey = "notAllowed" | "duplicate" | "unavailable";

export type MeterActionState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | { status: "error"; error?: MeterErrorKey; fields?: Record<string, FieldErrorKey> };

const uuid = z.uuid();

export async function saveMeter(
  _previous: MeterActionState,
  formData: FormData,
): Promise<MeterActionState> {
  const values = formValues(formData);
  const session = await getSession();
  const propertyId = uuid.safeParse(values.propertyId);
  const meterId = values.meterId ? uuid.safeParse(values.meterId) : null;
  if (
    !canAct(session, "meter.manage") ||
    !session.tenantId ||
    !propertyId.success ||
    meterId?.success === false
  ) {
    return { status: "error", error: "notAllowed" };
  }
  const parsed = meterInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };

  const columns = {
    meter_type: parsed.data.meterType,
    label: parsed.data.label,
    serial_number: parsed.data.serialNumber,
    unit: parsed.data.unit,
    active: parsed.data.active,
  };
  const supabase = await createClient();
  const result = meterId
    ? await supabase
        .from("meter")
        .update(columns)
        .eq("id", meterId.data!)
        .eq("property_id", propertyId.data)
        .is("deleted_at", null)
        .select("id")
    : await supabase
        .from("meter")
        .insert({ tenant_id: session.tenantId, property_id: propertyId.data, ...columns })
        .select("id");
  if (result.error) {
    if (result.error.code === "23505")
      return { status: "error", error: "duplicate", fields: { label: "invalid" } };
    if (result.error.code === "42501" || result.error.message.includes("row-level security")) {
      return { status: "error", error: "notAllowed" };
    }
    console.error("Meter save failed", result.error.message);
    return { status: "error", error: "unavailable" };
  }
  if (!result.data || result.data.length === 0) return { status: "error", error: "notAllowed" };
  revalidatePath(`/properties/${propertyId.data}`);
  return { status: "done", at: Date.now() };
}
