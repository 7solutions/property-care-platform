import { commandEndpoint } from "@/lib/reports/commands";

/** Saves a batch of checklist answers (keyed by item and room). Returns the report. */
export function PUT(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/answers">) {
  return commandEndpoint(request, "answers", context.params);
}
