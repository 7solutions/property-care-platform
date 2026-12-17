"use server";

import { revalidatePath } from "next/cache";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { saveOfficePhone } from "@/lib/field/office";
import { createClient } from "@/lib/supabase/server";

// The office phone the field app calls ("Pozovi kancelariju", urgent findings): a tenant setting,
// admins only. public.set_tenant_phone checks the role and the number again and audits it
// (migration 0032). One number for the pilot; the on-call number is an open question.

export type FieldSettingsState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | { status: "error"; error: "invalid" | "notAllowed" | "unavailable" };

export async function saveFieldSettings(
  _previous: FieldSettingsState,
  formData: FormData,
): Promise<FieldSettingsState> {
  const session = await getSession();
  if (!canAct(session, "settings.manage")) return { status: "error", error: "notAllowed" };
  const raw = formData.get("officePhone");
  const result = await saveOfficePhone(await createClient(), typeof raw === "string" ? raw : "");
  if (result.status === "error") return result;
  revalidatePath("/settings/field");
  return { status: "done", at: Date.now() };
}
