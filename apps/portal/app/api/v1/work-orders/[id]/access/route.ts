import { accessCaller, getFieldAccess } from "@/lib/field/api";
import { handle, orderId } from "@/lib/reports/api";

/**
 * Key location, codes and neighbour of an open order, requested on site by its technician
 * ("Prikaži podatke za pristup", decided 2026-12-09). The database checks that the order is the
 * caller's and scheduled or in progress, and writes an audit entry for every read; 404
 * otherwise. Never cached (Cache-Control: no-store); the app keeps it in memory only.
 */
export function GET(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/access">) {
  return handle(
    request,
    async (caller) => getFieldAccess(caller.supabase, orderId((await context.params).id)),
    accessCaller,
  );
}
