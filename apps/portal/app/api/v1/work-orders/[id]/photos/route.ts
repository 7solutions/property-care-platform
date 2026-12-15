import { commandEndpoint } from "@/lib/reports/commands";

/** Confirms an uploaded photo (step 2 after POST /uploads). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/photos">) {
  return commandEndpoint(request, "photo", context.params);
}
