import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Everything except static assets, the favicon and the API: /api/v1 authenticates each
  // request itself (bearer token or session cookie) and answers 401/403 as JSON, never with a
  // redirect to the login page.
  matcher: ["/((?!_next/static|_next/image|icon.svg|favicon.ico|api/v1/).*)"],
};
