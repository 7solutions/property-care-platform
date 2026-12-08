import { meterReadingsBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { saveReadings } from "@/lib/reports/service";

/** Saves meter readings (keyed by the client's reading id); warnings come from the database. Returns the report. */
export function PUT(
  request: Request,
  context: RouteContext<"/api/v1/work-orders/[id]/meter-readings">,
) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, meterReadingsBodySchema);
    return saveReadings(caller, id, body);
  });
}
