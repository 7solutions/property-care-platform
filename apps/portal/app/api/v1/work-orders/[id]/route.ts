import { fieldCaller, getFieldOrder } from "@/lib/field/api";
import { handle, orderId } from "@/lib/reports/api";

/**
 * One order for the field app (FA-10): property, rooms, checklist and meters. No access
 * details, only whether the technician may request them (GET .../access, audited).
 */
export function GET(request: Request, context: RouteContext<"/api/v1/work-orders/[id]">) {
  return handle(
    request,
    async (caller) => getFieldOrder(caller.supabase, orderId((await context.params).id)),
    fieldCaller,
  );
}
