"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth/session";
import { portalUrl } from "@/lib/env";
import { formValues } from "@/lib/forms";
import {
  StaffError,
  changeStaffRole,
  inviteStaff,
  removeStaff,
  resendInvite,
  sendPasswordLink,
  type StaffCaller,
  type StaffErrorCode,
} from "@/lib/staff/service";
import { createClient } from "@/lib/supabase/server";

// Staff management in the portal (decided 2026-12-08). The checks live in lib/staff/service.ts
// and in the database; these actions only bind them to the admin's session and the form.

export type StaffDone =
  | "invited"
  | "created"
  | "inviteFailed"
  | "roleChanged"
  | "removed"
  | "removedNotBanned"
  | "inviteSent"
  | "passwordLinkSent";

export type StaffActionState =
  | { status: "idle" }
  | { status: "done"; done: StaffDone }
  | {
      status: "error";
      error: StaffErrorCode;
      openOrders?: number;
      fields?: Record<string, string>;
      values?: Record<string, string>;
    };

async function caller(): Promise<StaffCaller> {
  return { session: await getSession(), supabase: await createClient(), portalUrl: portalUrl() };
}

async function run(
  step: () => Promise<StaffDone>,
  values?: Record<string, string>,
): Promise<StaffActionState> {
  try {
    const done = await step();
    revalidatePath("/users");
    return { status: "done", done };
  } catch (error) {
    if (!(error instanceof StaffError)) throw error;
    return {
      status: "error",
      error: error.code,
      ...(error.openOrders !== undefined ? { openOrders: error.openOrders } : {}),
      ...(error.fields ? { fields: error.fields } : {}),
      ...(values ? { values } : {}),
    };
  }
}

export async function inviteStaffAction(
  _previous: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  const values = formValues(formData);
  // Only these three fields go on; anything else the client sends (a tenant, an id) is ignored.
  const input = { fullName: values.fullName, email: values.email, role: values.role };
  return run(
    async () => {
      const result = await inviteStaff(await caller(), input);
      if (result.inviteFailed) return "inviteFailed";
      return result.status === "invited" ? "invited" : "created";
    },
    input as Record<string, string>,
  );
}

export async function changeRoleAction(
  _previous: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  return run(async () => {
    await changeStaffRole(await caller(), { id: formData.get("id"), role: formData.get("role") });
    return "roleChanged";
  });
}

export async function removeStaffAction(
  _previous: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  return run(async () => {
    const { banned } = await removeStaff(await caller(), String(formData.get("id") ?? ""));
    return banned ? "removed" : "removedNotBanned";
  });
}

export async function resendInviteAction(
  _previous: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  return run(async () => {
    await resendInvite(await caller(), String(formData.get("id") ?? ""));
    return "inviteSent";
  });
}

export async function sendPasswordLinkAction(
  _previous: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  return run(async () => {
    await sendPasswordLink(await caller(), String(formData.get("id") ?? ""));
    return "passwordLinkSent";
  });
}
