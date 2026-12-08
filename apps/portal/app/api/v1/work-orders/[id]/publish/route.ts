import { publishBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { publishReport } from "@/lib/reports/service";

/** "Objavi izvještaj vlasniku": completed → reviewed (office staff). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/publish">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, publishBodySchema);
    return publishReport(caller, id, body.ownerNote);
  });
}
