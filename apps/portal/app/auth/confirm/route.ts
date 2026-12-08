import { type NextRequest, NextResponse } from "next/server";
import { paths } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

/**
 * Where the invite email's link lands (Supabase "Invite user" template, see docs/runbook.md):
 * ?token_hash=…&type=invite. Verifying the token starts the new staff member's session (aal1);
 * they then choose a password and set up two-factor login. An invalid or used link goes to the
 * login page with a message. Only invites: other link types are not accepted here.
 */
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  const invalid = NextResponse.redirect(
    new URL(`${paths.login}?invite=invalid`, request.nextUrl.origin),
  );
  if (!tokenHash || type !== "invite") return invalid;

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "invite", token_hash: tokenHash });
  if (error) {
    console.error("Invite link failed", error.code ?? "", error.message);
    return invalid;
  }
  return NextResponse.redirect(new URL(paths.setPassword, request.nextUrl.origin));
}
