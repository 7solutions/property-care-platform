import { submitBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { submitReport } from "@/lib/reports/service";

/** In progress → completed: completeness check, findings, auto-publish (AP-45). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/submit">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, submitBodySchema);
    return submitReport(caller, id, body.timeSpentMinutes);
  });
}
