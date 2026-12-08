import { reopenBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { reopenReport } from "@/lib/reports/service";

/** Return for correction: completed → in progress, with a reason (office staff). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/reopen">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, reopenBodySchema);
    return reopenReport(caller, id, body.reason);
  });
}
