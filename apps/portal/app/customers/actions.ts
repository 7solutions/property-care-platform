"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  customerInputSchema,
  fieldErrors,
  memberInputSchema,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { customerColumnsFrom } from "@/lib/customers/data";
import { escapeLike } from "@/lib/customers/query";
import { formValues, isEmailTaken } from "@/lib/forms";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Every action checks the session and the permission first; writes go through the user's own
// Supabase session, so RLS and the audit triggers see the real actor (rules 3 and 7).

export type CustomerErrorKey = "notAllowed" | "notFound" | "conflict" | "unavailable";

export type CustomerFormState =
  | { status: "idle" }
  | {
      status: "error";
      error?: CustomerErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: Record<string, string>;
    };

const uuid = z.uuid();

function unavailable(context: string, message: string, values: Record<string, string> = {}) {
  console.error(context, message);
  return { status: "error", error: "unavailable", values } as const;
}

export async function createCustomer(
  _previous: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const values = formValues(formData);
  const session = await getSession();
  if (!canAct(session, "customer.create") || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = customerInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer")
    .insert({ tenant_id: session.tenantId, ...customerColumnsFrom(parsed.data) })
    .select("id")
    .single<{ id: string }>();
  if (error) return unavailable("Customer create failed", error.message, values);

  revalidatePath("/customers");
  redirect(`/customers/${data.id}`);
}

/**
 * Saves only if nobody changed the customer since the form was opened (updated_at from the
 * form), like the version check in docs/fsd.md §9; otherwise the user is told.
 */
export async function updateCustomer(
  _previous: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const values = formValues(formData);
  const id = uuid.safeParse(values.id);
  const session = await getSession();
  if (!canAct(session, "customer.update") || !id.success || !values.updatedAt) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = customerInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer")
    .update(customerColumnsFrom(parsed.data))
    .eq("id", id.data)
    .eq("updated_at", values.updatedAt)
    .select("id");
  if (error) return unavailable("Customer update failed", error.message, values);
  if (!data || data.length === 0) {
    const { data: exists } = await supabase
      .from("customer")
      .select("id")
      .eq("id", id.data)
      .maybeSingle();
    return { status: "error", error: exists ? "conflict" : "notFound", values };
  }

  revalidatePath("/customers");
  revalidatePath(`/customers/${id.data}`);
  redirect(`/customers/${id.data}`);
}

export type ActionState = { status: "idle" } | { status: "error"; error: CustomerErrorKey };

/** Soft delete (admin only, §3); owners and members lose access in the database at once. */
export async function deleteCustomer(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = uuid.safeParse(formData.get("id"));
  const session = await getSession();
  if (!canAct(session, "customer.delete") || !id.success) {
    return { status: "error", error: "notAllowed" };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id.data)
    .is("deleted_at", null)
    .select("id");
  if (error) {
    console.error("Customer delete failed", error.message);
    return { status: "error", error: "unavailable" };
  }
  if (!data || data.length === 0) return { status: "error", error: "notFound" };

  revalidatePath("/customers");
  redirect("/customers");
}

export type MemberErrorKey =
  "emailUnavailable" | "emailIsStaff" | "alreadyMember" | "notFound" | "notAllowed" | "unavailable";

export type AddMemberState =
  | { status: "idle" }
  | { status: "done"; name: string }
  | {
      status: "error";
      error?: MemberErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values: Record<string, string>;
    };

/**
 * Adds a family member (AP-12). A person already in this tenant is reused; otherwise the
 * server creates a Supabase account without a password (invitations come with AP-13) and
 * the profile, both with the service role. The membership itself is written with the user's
 * session, so the audit log records who added it. An email that exists elsewhere (another
 * tenant, or a removed account) gets the same generic message, so the form never reveals it.
 */
export async function addMember(
  _previous: AddMemberState,
  formData: FormData,
): Promise<AddMemberState> {
  const values = formValues(formData);
  const customerId = uuid.safeParse(values.customerId);
  const session = await getSession();
  if (!canAct(session, "customer.manageMembers") || !customerId.success || !session.tenantId) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = memberInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };
  const member = parsed.data;

  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customer")
    .select("id, language")
    .eq("id", customerId.data)
    .is("deleted_at", null)
    .maybeSingle<{ id: string; language: string }>();
  if (!customer) return { status: "error", error: "notFound", values };

  // Office staff see every profile of their tenant (RLS); compare the email exactly.
  const { data: candidates, error: lookupError } = await supabase
    .from("profiles")
    .select("id, email, role, deleted_at")
    .ilike("email", escapeLike(member.email));
  if (lookupError) return unavailable("Member lookup failed", lookupError.message, values);
  const existing = (
    (candidates ?? []) as {
      id: string;
      email: string;
      role: string | null;
      deleted_at: string | null;
    }[]
  ).find((row) => row.email.toLowerCase() === member.email);

  let profileId: string;
  let createdUserId: string | null = null;
  const admin = createAdminClient();
  if (existing) {
    if (existing.deleted_at) return { status: "error", error: "emailUnavailable", values };
    if (existing.role) return { status: "error", error: "emailIsStaff", values };
    profileId = existing.id;
  } else {
    const created = await admin.auth.admin.createUser({
      email: member.email,
      email_confirm: false,
    });
    if (created.error) {
      if (isEmailTaken(created.error))
        return { status: "error", error: "emailUnavailable", values };
      return unavailable("Member account create failed", created.error.message, values);
    }
    createdUserId = created.data.user.id;
    const profile = await admin.from("profiles").insert({
      id: createdUserId,
      tenant_id: session.tenantId,
      full_name: member.fullName,
      email: member.email,
      phone: member.phone,
      language: customer.language,
    });
    if (profile.error) {
      await admin.auth.admin.deleteUser(createdUserId);
      return unavailable("Member profile create failed", profile.error.message, values);
    }
    profileId = createdUserId;
  }

  const { error: memberError } = await supabase.from("customer_member").insert({
    tenant_id: session.tenantId,
    customer_id: customer.id,
    profile_id: profileId,
    role: member.role,
    can_approve: member.canApprove,
  });
  if (memberError) {
    // Undo an account created just for this membership (its profile goes with it).
    if (createdUserId) await admin.auth.admin.deleteUser(createdUserId);
    if (memberError.code === "23505") return { status: "error", error: "alreadyMember", values };
    return unavailable("Membership create failed", memberError.message, values);
  }

  revalidatePath(`/customers/${customer.id}`);
  return { status: "done", name: member.fullName };
}

export type MemberActionState = { status: "idle" } | { status: "error"; error: MemberErrorKey };

async function updateMember(
  formData: FormData,
  change: (
    memberId: string,
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<MemberActionState> {
  const memberId = uuid.safeParse(formData.get("memberId"));
  const customerId = uuid.safeParse(formData.get("customerId"));
  const session = await getSession();
  if (!canAct(session, "customer.manageMembers") || !memberId.success || !customerId.success) {
    return { status: "error", error: "notAllowed" };
  }
  const { data, error } = await change(memberId.data);
  if (error) {
    console.error("Membership update failed", error.message);
    return { status: "error", error: "unavailable" };
  }
  if (!data || data.length === 0) return { status: "error", error: "notFound" };
  revalidatePath(`/customers/${customerId.data}`);
  return { status: "idle" };
}

/** Grants or removes a family member's approval right (owners always approve). Audited. */
export async function setMemberApproval(
  _previous: MemberActionState,
  formData: FormData,
): Promise<MemberActionState> {
  const canApprove = formData.get("canApprove") === "true";
  const supabase = await createClient();
  return updateMember(formData, (memberId) =>
    supabase
      .from("customer_member")
      .update({ can_approve: canApprove })
      .eq("id", memberId)
      .eq("role", "member")
      .is("deleted_at", null)
      .select("id"),
  );
}

/** Removes a member (soft delete); their access ends in the database at once. Audited. */
export async function removeMember(
  _previous: MemberActionState,
  formData: FormData,
): Promise<MemberActionState> {
  const supabase = await createClient();
  return updateMember(formData, (memberId) =>
    supabase
      .from("customer_member")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", memberId)
      .is("deleted_at", null)
      .select("id"),
  );
}
