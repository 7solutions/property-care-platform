import { startBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { startReport } from "@/lib/reports/service";

/** Scheduled → in progress. Office: optional performedBy (the technician who did the visit). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/start">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, startBodySchema);
    return startReport(caller, id, body);
  });
}
