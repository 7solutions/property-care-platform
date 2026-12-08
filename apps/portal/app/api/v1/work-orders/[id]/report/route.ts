import { handle, orderId } from "@/lib/reports/api";
import { getReport } from "@/lib/reports/service";

/** The report: order, checklist, rooms, meters, answers, photos, readings, findings. Returns the report. */
export function GET(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/report">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    return getReport(caller, id);
  });
}
