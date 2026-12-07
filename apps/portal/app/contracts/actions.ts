"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  changePackageInputSchema,
  contractInputSchema,
  contractTermsInputSchema,
  endContractInputSchema,
  fieldErrors,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import {
  contractDraftColumnsFrom,
  contractTermsColumnsFrom,
  getContract,
  type ContractRow,
} from "@/lib/contracts/data";
import { dayBefore } from "@/lib/contracts/dates";
import { formValues } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";

// Every action checks the session and the permission first. Writes go through the user's own
// Supabase session, so RLS, the contract rules and the audit triggers see the real actor: the
// database refuses a dispatcher's price or activation even if a check here were missing.

export type ContractErrorKey =
  | "notAllowed"
  | "notFound"
  | "conflict"
  | "unavailable"
  | "draftExists"
  | "packageUnavailable"
  | "overlap"
  | "ended"
  | "priceNotAllowed"
  | "startAfterCurrent"
  | "endBeforeStart"
  | "notActive";

export type FormValues = Record<string, string>;

export type ContractFormState =
  | { status: "idle" }
  | {
      status: "error";
      error?: ContractErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: FormValues;
    };

export type ContractActionState =
  | { status: "idle" }
  | { status: "error"; error?: ContractErrorKey; fields?: Record<string, FieldErrorKey> };

const uuid = z.uuid();

/** The contract rules' refusals (migration 0011) as messages for the form. */
function errorKey(context: string, error: { code?: string; message: string }): ContractErrorKey {
  const { code, message } = error;
  if (code === "23505") return "draftExists";
  if (message.includes("package is not available")) return "packageUnavailable";
  if (message.includes("overlaps another active contract")) return "overlap";
  if (message.includes("ended contract cannot be changed")) return "ended";
  if (message.includes("Only an admin can set a contract price")) return "priceNotAllowed";
  if (message.includes("contract_end_after_start")) return "endBeforeStart";
  if (message.includes("Only an admin")) return "notAllowed";
  if (message.includes("terms of an active contract")) return "conflict";
  console.error(context, message);
  return "unavailable";
}

function revalidateContract(contract: Pick<ContractRow, "id" | "property_id" | "customer_id">) {
  revalidatePath("/contracts");
  revalidatePath(`/contracts/${contract.id}`);
  revalidatePath(`/properties/${contract.property_id}`);
  revalidatePath(`/customers/${contract.customer_id}`);
}

/** The package's price, for a draft whose price field was cleared. */
async function packagePrice(packageId: string): Promise<number | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("package")
    .select("price_cents")
    .eq("id", packageId)
    .maybeSingle<{ price_cents: number }>();
  return data?.price_cents ?? null;
}

/** A draft for a property (AP-30); dispatchers at the package price. */
export async function createContract(
  _previous: ContractFormState,
  formData: FormData,
): Promise<ContractFormState> {
  const values = formValues(formData);
  const session = await getSession();
  if (!canAct(session, "contract.draft") || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = contractInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };
  if (parsed.data.priceCents !== null && !canAct(session, "contract.manage")) {
    return { status: "error", error: "priceNotAllowed", values };
  }

  const supabase = await createClient();
  const { data: property } = await supabase
    .from("property")
    .select("id, customer_id")
    .eq("id", parsed.data.propertyId)
    .is("deleted_at", null)
    .maybeSingle<{ id: string; customer_id: string }>();
  if (!property) return { status: "error", fields: { propertyId: "invalid" }, values };

  const { data, error } = await supabase
    .from("contract")
    .insert({
      tenant_id: session.tenantId,
      customer_id: property.customer_id,
      property_id: property.id,
      ...contractDraftColumnsFrom(parsed.data),
    })
    .select("id")
    .single<{ id: string }>();
  if (error) {
    return { status: "error", error: errorKey("Contract create failed", error), values };
  }

  revalidateContract({ id: data.id, property_id: property.id, customer_id: property.customer_id });
  redirect(`/contracts/${data.id}`);
}

/**
 * Saves a draft (package, price, start and terms) or, for an active contract, only the terms
 * (admins). Only if nobody changed the contract since the form was opened (updated_at).
 */
export async function updateContract(
  _previous: ContractFormState,
  formData: FormData,
): Promise<ContractFormState> {
  const values = formValues(formData);
  const id = uuid.safeParse(values.id);
  const session = await getSession();
  if (!canAct(session, "contract.draft") || !id.success || !values.updatedAt) {
    return { status: "error", error: "notAllowed", values };
  }
  const contract = await getContract(id.data);
  if (!contract) return { status: "error", error: "notFound", values };
  if (contract.effectiveStatus === "ended") return { status: "error", error: "ended", values };

  let columns: Record<string, unknown>;
  if (contract.status === "draft") {
    const parsed = contractInputSchema.safeParse({ ...values, propertyId: contract.property_id });
    if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };
    const isAdmin = canAct(session, "contract.manage");
    columns = contractDraftColumnsFrom(parsed.data);
    if (!isAdmin) {
      // Dispatchers never send a price: the database keeps it, or takes the new package's.
      delete columns.price_cents;
    } else if (parsed.data.priceCents === null) {
      const price = await packagePrice(parsed.data.packageId);
      if (price === null) return { status: "error", error: "packageUnavailable", values };
      columns.price_cents = price;
    }
  } else {
    if (!canAct(session, "contract.manage"))
      return { status: "error", error: "notAllowed", values };
    const parsed = contractTermsInputSchema.safeParse(values);
    if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };
    columns = contractTermsColumnsFrom(parsed.data);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract")
    .update(columns)
    .eq("id", contract.id)
    .eq("updated_at", values.updatedAt)
    .is("deleted_at", null)
    .select("id");
  if (error) return { status: "error", error: errorKey("Contract update failed", error), values };
  if (!data || data.length === 0) return { status: "error", error: "conflict", values };

  revalidateContract(contract);
  redirect(`/contracts/${contract.id}`);
}

/** Common start of the detail page's actions: permission, id, the contract. */
async function contractAction(
  formData: FormData,
  action: "contract.manage" | "contract.changePackage",
) {
  const id = uuid.safeParse(formData.get("id"));
  const session = await getSession();
  if (!canAct(session, action) || !id.success || !session.tenantId) return null;
  const contract = await getContract(id.data);
  return contract ? { contract, tenantId: session.tenantId } : null;
}

/** Activation by an admin; the terms are fixed from then on. */
export async function activateContract(
  _previous: ContractActionState,
  formData: FormData,
): Promise<ContractActionState> {
  const found = await contractAction(formData, "contract.manage");
  if (!found) return { status: "error", error: "notAllowed" };
  const { contract } = found;
  if (contract.status !== "draft") return { status: "error", error: "conflict" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract")
    .update({ status: "active" })
    .eq("id", contract.id)
    .eq("status", "draft")
    .select("id");
  if (error) return { status: "error", error: errorKey("Contract activation failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "conflict" };
  revalidateContract(contract);
  return { status: "idle" };
}

/** Sets the contract's last day; in the past, the database marks it ended at once. */
export async function endContract(
  _previous: ContractActionState,
  formData: FormData,
): Promise<ContractActionState> {
  const found = await contractAction(formData, "contract.manage");
  if (!found) return { status: "error", error: "notAllowed" };
  const { contract } = found;
  if (contract.effectiveStatus !== "active") return { status: "error", error: "notActive" };
  const parsed = endContractInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };
  if (parsed.data.endDate < contract.start_date) {
    return { status: "error", error: "endBeforeStart" };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("contract")
    .update({ end_date: parsed.data.endDate })
    .eq("id", contract.id);
  if (error) return { status: "error", error: errorKey("Contract end failed", error) };
  revalidateContract(contract);
  return { status: "idle" };
}

/**
 * "Promijeni paket": a draft for the new package with the same limits and authority, and the
 * current contract ending the day before it starts. The draft is written first (it fails if
 * the property already has one); if ending the current contract then fails, the draft is
 * removed again so nothing is left half done.
 */
export async function changeContractPackage(
  _previous: ContractActionState,
  formData: FormData,
): Promise<ContractActionState> {
  const found = await contractAction(formData, "contract.changePackage");
  if (!found) return { status: "error", error: "notAllowed" };
  const { contract, tenantId } = found;
  if (contract.effectiveStatus !== "active") return { status: "error", error: "notActive" };
  const parsed = changePackageInputSchema.safeParse(formValues(formData));
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error) };
  if (parsed.data.startDate <= contract.start_date) {
    return { status: "error", error: "startAfterCurrent" };
  }

  const supabase = await createClient();
  const { data: draft, error } = await supabase
    .from("contract")
    .insert({
      tenant_id: tenantId,
      customer_id: contract.customer_id,
      property_id: contract.property_id,
      package_id: parsed.data.packageId,
      start_date: parsed.data.startDate,
      notice_period_days: contract.notice_period_days,
      limit_without_approval_cents: contract.limit_without_approval_cents,
      emergency_limit_cents: contract.emergency_limit_cents,
      response_deadline_hours: contract.response_deadline_hours,
      scope_of_authority: contract.scope_of_authority,
      notes: contract.notes,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) return { status: "error", error: errorKey("Package change draft failed", error) };

  const { error: endError } = await supabase
    .from("contract")
    .update({ end_date: dayBefore(parsed.data.startDate) })
    .eq("id", contract.id);
  if (endError) {
    await supabase
      .from("contract")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", draft.id);
    return { status: "error", error: errorKey("Package change end failed", endError) };
  }

  revalidateContract(contract);
  redirect(`/contracts/${draft.id}`);
}

/** Soft delete of a draft (admins only); active and ended contracts stay. */
export async function deleteContractDraft(
  _previous: ContractActionState,
  formData: FormData,
): Promise<ContractActionState> {
  const found = await contractAction(formData, "contract.manage");
  if (!found) return { status: "error", error: "notAllowed" };
  const { contract } = found;
  if (contract.status !== "draft") return { status: "error", error: "notAllowed" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", contract.id)
    .is("deleted_at", null)
    .select("id");
  if (error) return { status: "error", error: errorKey("Contract delete failed", error) };
  if (!data || data.length === 0) return { status: "error", error: "notFound" };
  revalidateContract(contract);
  redirect(`/properties/${contract.property_id}`);
}
