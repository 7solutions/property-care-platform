"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resetSecondFactorFor, type ResetState } from "@/lib/users/mfa-reset";

export type { ResetErrorKey, ResetState } from "@/lib/users/mfa-reset";

/**
 * Two-factor reset by an admin (lib/users/mfa-reset.ts): the database checks with the admin's own
 * token before any factor is deleted.
 */
export async function resetSecondFactor(
  _previous: ResetState,
  formData: FormData,
): Promise<ResetState> {
  const targetId = z.uuid().safeParse(formData.get("profileId"));
  if (!targetId.success) return { status: "error", error: "notAllowed" };
  const result = await resetSecondFactorFor(await getSession(), targetId.data, {
    supabase: await createClient(),
  });
  revalidatePath("/users");
  return result;
}
