import type { Me } from "@pcp/shared";
import { ApiError } from "../api/client";

type AuthErrorLike = { name?: string; status?: number };

/** The part of supabase.auth used when the app starts (injected for tests). */
export type RestoreAuth = {
  getSession(): Promise<{ data: { session: object | null }; error: AuthErrorLike | null }>;
  mfa: {
    getAuthenticatorAssuranceLevel(): Promise<{
      data: { currentLevel: string | null } | null;
      error: AuthErrorLike | null;
    }>;
  };
  signOut(options?: { scope?: "global" | "local" | "others" }): Promise<unknown>;
};

export type RestoredSession = { status: "signedOut" } | { status: "signedIn"; me: Me | null };

/**
 * On start: a stored session counts only if it completed two-factor login (aal2) and belongs to
 * a technician. A half-finished login (password only) is dropped. If the profile cannot be
 * loaded for now (offline, server trouble) the technician stays signed in; the screens show
 * the connection problem instead.
 */
export async function restoreSession(
  auth: RestoreAuth,
  loadMe: () => Promise<Me>,
): Promise<RestoredSession> {
  const { data, error } = await auth.getSession();
  if (error || !data.session) return { status: "signedOut" };

  const aal = await auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal.error || aal.data?.currentLevel !== "aal2") {
    await auth.signOut({ scope: "local" });
    return { status: "signedOut" };
  }

  let me: Me;
  try {
    me = await loadMe();
  } catch (loadError) {
    if (loadError instanceof ApiError && loadError.retryable)
      return { status: "signedIn", me: null };
    await auth.signOut({ scope: "local" });
    return { status: "signedOut" };
  }
  if (me.role !== "technician" || !me.tenantId) {
    await auth.signOut({ scope: "local" });
    return { status: "signedOut" };
  }
  return { status: "signedIn", me };
}
