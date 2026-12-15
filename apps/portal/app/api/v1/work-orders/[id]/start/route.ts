import { commandEndpoint } from "@/lib/reports/commands";

/**
 * Scheduled → in progress. Office: optional performedBy (the technician who did the visit); the
 * app sends its position. Returns the report. Idempotency-Key: see lib/reports/commands.ts.
 */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/start">) {
  return commandEndpoint(request, "start", context.params);
}
