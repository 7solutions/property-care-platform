import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canResetSecondFactor, type Session } from "@/lib/auth/access";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResetErrorKey =
  "notAllowed" | "nothingToReset" | "resetFailed" | "logFailed" | "unavailable";

export type ResetState =
  { status: "idle" } | { status: "done"; name: string } | { status: "error"; error: ResetErrorKey };

/** The factor calls: Supabase's admin API (the auth schema is Supabase's) and the audit step. */
export type FactorCalls = {
  list(userId: string): Promise<{ ids: string[] } | null>;
  remove(id: string, userId: string): Promise<boolean>;
  log(targetId: string, actorId: string, factorIds: string[]): Promise<boolean>;
};

export type MfaResetDeps = { supabase: Pick<SupabaseClient, "rpc">; factors?: FactorCalls };

const fail = (error: ResetErrorKey): ResetState => ({ status: "error", error });

/**
 * Recovery when a user loses their authenticator (decided 2026-12-07; tightened 2026-12-08).
 * 1. Never one's own (also refused in the database).
 * 2. public.authorize_mfa_reset, with the admin's own token, before anything is deleted: the actor
 *    is an active admin (password and verified TOTP) of the target's tenant. So the admin doing a
 *    reset always remains a working admin. Recovery for the last admin is the runbook procedure.
 * 3. The factors are deleted through the admin API, then the reset is written to audit_log through
 *    public.log_mfa_reset (service role), which checks the actor again. If logging fails, the admin
 *    is told.
 */
export async function resetSecondFactorFor(
  session: Session | null,
  targetId: string,
  deps: MfaResetDeps,
): Promise<ResetState> {
  if (!session || !canResetSecondFactor(session, targetId)) return fail("notAllowed");

  const authorized = await deps.supabase.rpc("authorize_mfa_reset", { p_target: targetId });
  if (authorized.error) {
    if (authorized.error.code === "42501" || authorized.error.code === "P0002") {
      return fail("notAllowed");
    }
    console.error(
      "Two-factor reset check failed",
      authorized.error.code ?? "",
      authorized.error.message,
    );
    return fail("unavailable");
  }
  const name = String(authorized.data);

  const factors = deps.factors ?? adminFactorCalls();
  const listed = await factors.list(targetId);
  if (!listed) return fail("unavailable");
  if (listed.ids.length === 0) return fail("nothingToReset");

  const deleted: string[] = [];
  let deleteFailed = false;
  for (const id of listed.ids) {
    if (!(await factors.remove(id, targetId))) {
      deleteFailed = true;
      break;
    }
    deleted.push(id);
  }

  // Log what was actually deleted, even if a later factor failed (rule 7).
  if (deleted.length > 0 && !(await factors.log(targetId, session.userId, deleted))) {
    console.error("MFA reset done but not audited", {
      target: targetId,
      actor: session.userId,
      factors: deleted,
    });
    return fail("logFailed");
  }
  if (deleteFailed) return fail("resetFailed");
  return { status: "done", name };
}

function adminFactorCalls(): FactorCalls {
  const admin = createAdminClient();
  return {
    async list(userId) {
      const { data, error } = await admin.auth.admin.mfa.listFactors({ userId });
      return error ? null : { ids: data.factors.map((factor) => factor.id) };
    },
    async remove(id, userId) {
      const { error } = await admin.auth.admin.mfa.deleteFactor({ id, userId });
      return !error;
    },
    async log(targetId, actorId, factorIds) {
      const { error } = await admin.rpc("log_mfa_reset", {
        p_target_profile_id: targetId,
        p_actor_id: actorId,
        p_factor_ids: factorIds,
      });
      if (error) console.error("MFA reset audit failed", error.message);
      return !error;
    },
  };
}
