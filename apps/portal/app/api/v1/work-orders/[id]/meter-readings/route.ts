import { commandEndpoint } from "@/lib/reports/commands";

/** Saves meter readings (keyed by the client's reading id); warnings come from the database. Returns the report. */
export function PUT(
  request: Request,
  context: RouteContext<"/api/v1/work-orders/[id]/meter-readings">,
) {
  return commandEndpoint(request, "meterReadings", context.params);
}
