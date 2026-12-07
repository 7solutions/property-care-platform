"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  checklistItemsFromForm,
  checklistTemplateInputSchema,
  fieldErrors,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";

// Checklist templates: admins only (checklist.manage, decided 2026-12-07); office staff read
// them. Writes go through the user's own session, so RLS refuses anyone else and the audit
// trigger records items, active and deletion (migration 0014). Work orders keep the items they
// copied, so a change here never reaches existing orders.

export type ChecklistErrorKey =
  "notAllowed" | "notFound" | "conflict" | "unavailable" | "duplicate";

export type ChecklistFormState =
  | { status: "idle" }
  | {
      status: "error";
      error?: ChecklistErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: Record<string, string>;
    };

const uuid = z.uuid();

function failed(context: string, error: { code?: string; message: string }): ChecklistErrorKey {
  if (error.code === "23505") return "duplicate";
  console.error(context, error.message);
  return "unavailable";
}

/** A new template, or changes to one (with the form's updated_at, so no edit is lost). */
export async function saveChecklistTemplate(
  _previous: ChecklistFormState,
  formData: FormData,
): Promise<ChecklistFormState> {
  const values = formValues(formData);
  const session = await getSession();
  const editing = Boolean(values.id);
  const id = uuid.safeParse(values.id);
  if (!canAct(session, "checklist.manage") || !session.tenantId || (editing && !id.success)) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = checklistTemplateInputSchema.safeParse(values);
  const items = checklistItemsFromForm(values);
  if (!parsed.success || !items.ok) {
    return {
      status: "error",
      fields: {
        ...(parsed.success ? {} : fieldErrors(parsed.error)),
        ...(items.ok ? {} : items.fields),
      },
      values,
    };
  }

  const columns = {
    name: parsed.data.name,
    work_order_type: parsed.data.workOrderType,
    package_id: parsed.data.packageId,
    active: parsed.data.active,
    // New items get their id here; answers in visit reports refer to it.
    items: items.items.map((item) => ({ ...item, id: item.id ?? crypto.randomUUID() })),
  };
  const supabase = await createClient();
  if (editing && id.success) {
    const { data, error } = await supabase
      .from("checklist_template")
      .update(columns)
      .eq("id", id.data)
      .eq("updated_at", values.updatedAt ?? "")
      .is("deleted_at", null)
      .select("id");
    if (error) return { status: "error", error: failed("Checklist update failed", error), values };
    if (!data || data.length === 0) return { status: "error", error: "conflict", values };
  } else {
    const { error } = await supabase
      .from("checklist_template")
      .insert({ tenant_id: session.tenantId, ...columns });
    if (error) return { status: "error", error: failed("Checklist create failed", error), values };
  }

  revalidatePath("/settings/checklists");
  redirect("/settings/checklists");
}
