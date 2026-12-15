import { commandEndpoint } from "@/lib/reports/commands";

/** In progress → completed: completeness check, findings, auto-publish (AP-45). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/submit">) {
  return commandEndpoint(request, "submit", context.params);
}
