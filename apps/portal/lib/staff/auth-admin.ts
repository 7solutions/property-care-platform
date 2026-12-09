import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/env";
import { isEmailTaken } from "@/lib/forms";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The account side of staff management (decided 2026-12-08). Supabase's admin API is the only way
 * to create, invite, ban or delete an auth account, so these four calls use the service role.
 * Callers use them only after the admin's own token has passed the checks in the database
 * (public.staff_email_in_use, create_staff_profile, remove_staff, staff_list). Nothing else of
 * the service-role client leaves this module: no table, RPC or storage access.
 */
export type StaffAuthAdmin = {
  /** An account with no password; nothing is sent (technicians, and the first step of an invite). */
  createWithoutPassword(
    email: string,
  ): Promise<{ id: string } | { error: "emailTaken" | "failed" }>;
  /** Sends Supabase's invite email to an existing account that has not been confirmed. */
  invite(email: string, redirectTo: string): Promise<{ ok: true } | { error: "failed" }>;
  /** Undoes an account whose profile could not be created. */
  deleteUser(id: string): Promise<void>;
  /** A removed staff member: no session can be refreshed, no new login. */
  ban(id: string): Promise<boolean>;
  /**
   * Supabase's password-recovery email, for staff who opened the invite link but never set a
   * password. The admin API only generates such links and sends nothing, so this goes through the
   * public recovery endpoint with the anon key (no service role, no session); Supabase sends it
   * with the "Reset password" template (docs/runbook.md). Called only after
   * public.request_password_link has passed with the admin's token.
   */
  sendPasswordLink(
    email: string,
    redirectTo: string,
  ): Promise<{ ok: true } | { error: "tooSoon" | "failed" }>;
};

/** Long enough to be permanent (100 years); Supabase has no "forever". */
const permanentBan = "876000h";

export function staffAuthAdmin(): StaffAuthAdmin {
  const accounts = () => createAdminClient().auth.admin;
  return {
    async createWithoutPassword(email) {
      const { data, error } = await accounts().createUser({ email, email_confirm: false });
      if (error || !data?.user) {
        if (isEmailTaken(error)) return { error: "emailTaken" };
        console.error("Staff account create failed", error?.code ?? "", error?.message);
        return { error: "failed" };
      }
      return { id: data.user.id };
    },
    async invite(email, redirectTo) {
      const { error } = await accounts().inviteUserByEmail(email, { redirectTo });
      if (error) {
        console.error("Staff invite failed", error.code ?? "", error.message);
        return { error: "failed" };
      }
      return { ok: true };
    },
    async deleteUser(id) {
      const { error } = await accounts().deleteUser(id);
      if (error) console.error("Staff account undo failed", id, error.message);
    },
    async ban(id) {
      const { error } = await accounts().updateUserById(id, { ban_duration: permanentBan });
      if (error) console.error("Staff ban failed", id, error.message);
      return !error;
    },
    async sendPasswordLink(email, redirectTo) {
      const { url, anonKey } = supabaseEnv();
      const publicAuth = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
      }).auth;
      const { error } = await publicAuth.resetPasswordForEmail(email, { redirectTo });
      if (error) {
        if (error.status === 429 || error.code === "over_email_send_rate_limit") {
          return { error: "tooSoon" };
        }
        console.error("Staff password link failed", error.code ?? "", error.message);
        return { error: "failed" };
      }
      return { ok: true };
    },
  };
}
