"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canResetSecondFactor } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type ResetErrorKey =
  "notAllowed" | "nothingToReset" | "resetFailed" | "logFailed" | "unavailable";

export type ResetState =
  { status: "idle" } | { status: "done"; name: string } | { status: "error"; error: ResetErrorKey };

const fail = (error: ResetErrorKey): ResetState => ({ status: "error", error });

/**
 * Recovery when a user loses their authenticator: an admin at aal2 deletes the user's
 * factors with Supabase's admin API (the auth schema is managed by Supabase), then the
 * reset is written to audit_log through public.log_mfa_reset (service role only), which
 * checks again that the actor is an active admin of the same tenant. If the API call
 * fails, nothing is logged; if logging fails, the admin is told.
 */
export async function resetSecondFactor(
  _previous: ResetState,
  formData: FormData,
): Promise<ResetState> {
  const targetId = z.string().uuid().safeParse(formData.get("profileId"));
  const session = await getSession();
  if (!session || !targetId.success || !canResetSecondFactor(session, targetId.data)) {
    return fail("notAllowed");
  }

  // Read through RLS with the admin's own session: only profiles of their tenant are visible.
  const supabase = await createClient();
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("id", targetId.data)
    .maybeSingle<{ id: string; full_name: string }>();
  if (profileError) return fail("unavailable");
  if (!profile) return fail("notAllowed");

  const admin = createAdminClient();
  const listed = await admin.auth.admin.mfa.listFactors({ userId: profile.id });
  if (listed.error) return fail("unavailable");
  if (listed.data.factors.length === 0) return fail("nothingToReset");

  const deleted: string[] = [];
  let deleteFailed = false;
  for (const factor of listed.data.factors) {
    const result = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: profile.id });
    if (result.error) {
      deleteFailed = true;
      break;
    }
    deleted.push(factor.id);
  }

  // Log what was actually deleted, even if a later factor failed (rule 7).
  if (deleted.length > 0) {
    const logged = await admin.rpc("log_mfa_reset", {
      p_target_profile_id: profile.id,
      p_actor_id: session.userId,
      p_factor_ids: deleted,
    });
    if (logged.error) {
      console.error("MFA reset done but not audited", {
        target: profile.id,
        actor: session.userId,
        factors: deleted,
        error: logged.error.message,
      });
      revalidatePath("/users");
      return fail("logFailed");
    }
  }

  revalidatePath("/users");
  if (deleteFailed) return fail("resetFailed");
  return { status: "done", name: profile.full_name };
}
