import "server-only";
import { createClient } from "@supabase/supabase-js";
import { serviceRoleKey, supabaseEnv } from "@/lib/env";

/**
 * Supabase client with the service role, for the admin API (e.g. deleting a user's MFA
 * factor). It bypasses RLS: callers check permissions first (lib/auth/access.ts).
 */
export function createAdminClient() {
  return createClient(supabaseEnv().url, serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
