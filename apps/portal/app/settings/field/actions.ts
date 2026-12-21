"use server";

import { revalidatePath } from "next/cache";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { saveOfficeLocation, saveOfficePhone } from "@/lib/field/office";
import { createClient } from "@/lib/supabase/server";

// The office phone the field app calls ("Pozovi kancelariju", urgent findings): a tenant setting,
// admins only. public.set_tenant_phone checks the role and the number again and audits it
// (migration 0032). One number for the pilot; the on-call number is an open question. The office
// location, where the suggested visit order starts, the same way (public.set_office_location,
// migration 0036).

export type FieldSettingsState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | { status: "error"; error: "notAllowed" | "unavailable" }
  | { status: "error"; error: "invalid"; field: "officePhone" | "officeLocation" };

export async function saveFieldSettings(
  _previous: FieldSettingsState,
  formData: FormData,
): Promise<FieldSettingsState> {
  const session = await getSession();
  if (!canAct(session, "settings.manage")) return { status: "error", error: "notAllowed" };
  const text = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === "string" ? raw : "";
  };
  const supabase = await createClient();
  const phone = await saveOfficePhone(supabase, text("officePhone"));
  if (phone.status === "error") return failure(phone.error, "officePhone");
  const location = await saveOfficeLocation(supabase, text("officeLocation"));
  if (location.status === "error") return failure(location.error, "officeLocation");
  revalidatePath("/settings/field");
  return { status: "done", at: Date.now() };
}

function failure(
  error: "invalid" | "notAllowed" | "unavailable",
  field: "officePhone" | "officeLocation",
): FieldSettingsState {
  return error === "invalid" ? { status: "error", error, field } : { status: "error", error };
}
