import { answersBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { saveAnswers } from "@/lib/reports/service";

/** Saves a batch of checklist answers (keyed by item and room). Returns the report. */
export function PUT(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/answers">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, answersBodySchema);
    return saveAnswers(caller, id, body);
  });
}
