import { commandEndpoint } from "@/lib/reports/commands";

/**
 * The technician tapped "Pozovi kancelariju" after an urgent finding (FA-32): recorded on the
 * finding's alert, first tap only. Returns { calledOfficeAt } (null when the finding has no alert).
 */
export function POST(
  request: Request,
  context: RouteContext<"/api/v1/work-orders/[id]/urgent-call">,
) {
  return commandEndpoint(request, "urgentCall", context.params);
}
