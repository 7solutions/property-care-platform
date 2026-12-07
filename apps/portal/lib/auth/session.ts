import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { parseClaims, paths, portalAccess, type Session } from "./access";

/** The verified session of the current request, or null. */
export async function getSession(): Promise<Session | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return null;
  return parseClaims(data.claims);
}

/**
 * For every portal page: redirects to login or the second factor when needed, and tells the
 * page whether to show its content or the no-access screen.
 */
export async function requirePortalPage(): Promise<
  { access: "allowed"; session: Session } | { access: "denied"; session: Session }
> {
  const session = await getSession();
  const access = portalAccess(session);
  if (access === "login" || !session) redirect(paths.login);
  if (access === "secondFactor") redirect(paths.verify);
  return { access, session };
}

/** For the two-factor pages: only signed-in office staff who still need aal2. */
export async function requireSecondFactorPage(): Promise<Session> {
  const session = await getSession();
  const access = portalAccess(session);
  if (access === "login" || !session) redirect(paths.login);
  if (access !== "secondFactor") redirect(paths.home);
  return session;
}
