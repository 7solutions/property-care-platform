import "server-only";
import { createClient } from "@/lib/supabase/server";
import { parseClaims, type Session } from "./access";

/** The verified session of the current request, or null. */
export async function getSession(): Promise<Session | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return null;
  return parseClaims(data.claims);
}
