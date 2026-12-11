import "server-only";
import { redirect } from "next/navigation";
import { loadFailed } from "@/lib/data/load-error";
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
  if (access === "fieldApp") redirect(paths.fieldApp);
  if (access === "allowed" && !(await profileIsActive(session.userId))) {
    // Removed (or moved) since the token was issued: the database already refuses every read;
    // show the no-access screen instead of an empty portal (decided 2026-12-08).
    return { access: "denied", session };
  }
  return { access, session };
}

/** Is the caller's own profile still visible? RLS hides it once it is removed. */
async function profileIsActive(userId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  if (error) loadFailed("Own profile", error);
  return data !== null;
}

/** For the setup-complete page: technicians with two-factor login (decided 2026-12-09). */
export async function requireFieldAppPage(): Promise<Session> {
  const session = await getSession();
  const access = portalAccess(session);
  if (access === "login" || !session) redirect(paths.login);
  if (access === "secondFactor") redirect(paths.verify);
  if (access !== "fieldApp") redirect(paths.home);
  return session;
}

/** For the two-factor pages: only signed-in staff (office and technicians) who still need aal2. */
export async function requireSecondFactorPage(): Promise<Session> {
  const session = await getSession();
  const access = portalAccess(session);
  if (access === "login" || !session) redirect(paths.login);
  if (access !== "secondFactor") redirect(paths.home);
  return session;
}
