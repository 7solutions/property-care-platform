import { commandEndpoint } from "@/lib/reports/commands";

/**
 * Removes a wrong photo before submit (soft delete, audited): the technician their own photos,
 * office staff any, while the order is in progress. A meter reading loses the photo, so submit
 * asks for a new one. Returns the report.
 */
export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/work-orders/[id]/photos/[photoId]">,
) {
  return commandEndpoint(request, "removePhoto", context.params);
}
