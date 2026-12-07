import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { parseClaims, routeRequest } from "@/lib/auth/access";
import { supabaseEnv } from "@/lib/env";

/**
 * Refreshes the Supabase session cookie on every request and routes by the verified token:
 * no session → /login, office staff without two-factor (aal1) → /login/verify.
 * Pages still check access themselves (lib/auth/session.ts), and the database requires
 * aal2 for staff access.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { url, anonKey } = supabaseEnv();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet)
          response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const target = routeRequest(
    request.nextUrl.pathname,
    request.nextUrl.search,
    parseClaims(data?.claims),
  );
  if (!target) return response;

  const redirectUrl = new URL(target, request.nextUrl.origin);
  return copyCookies(response, NextResponse.redirect(redirectUrl));
}

function copyCookies(from: NextResponse, to: NextResponse) {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  return to;
}
