import { fieldCaller, getFieldHistory } from "@/lib/field/api";
import { handle, orderId } from "@/lib/reports/api";

/**
 * The property's last 3 published visits for the technician on site: findings and meter
 * readings, no prices, notes or names (FA, decided 2026-12-15). The database checks that the
 * order is the caller's and open; 404 otherwise. The app caches it with the order.
 */
export function GET(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/history">) {
  return handle(
    request,
    async (caller) => getFieldHistory(caller.supabase, orderId((await context.params).id)),
    fieldCaller,
  );
}
