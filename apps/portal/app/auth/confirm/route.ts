import { type NextRequest, NextResponse } from "next/server";
import { paths } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

/** The link types this route accepts, and where an invalid one sends the visitor. */
const accepted = {
  // Supabase "Invite user" template (docs/runbook.md).
  invite: "invite=invalid",
  // Supabase "Reset password" template: the password link for staff who opened the invite link
  // but never set a password (decided 2026-12-08).
  recovery: "link=invalid",
} as const;

/**
 * Where the invite and password links land: ?token_hash=…&type=invite|recovery. Verifying the
 * token starts the user's session (aal1); they then choose a password and set up two-factor login.
 * An invalid or used link goes to the login page with a message. Other link types are not accepted.
 */
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  const redirectInvalid = (query: string) =>
    NextResponse.redirect(new URL(`${paths.login}?${query}`, request.nextUrl.origin));
  if (!tokenHash || (type !== "invite" && type !== "recovery")) {
    return redirectInvalid(accepted.invite);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    console.error(`${type} link failed`, error.code ?? "", error.message);
    return redirectInvalid(accepted[type]);
  }
  return NextResponse.redirect(new URL(paths.setPassword, request.nextUrl.origin));
}
