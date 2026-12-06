import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Everything except static assets, the favicon and the public health check.
  matcher: ["/((?!_next/static|_next/image|icon.svg|favicon.ico|api/v1/health).*)"],
};
