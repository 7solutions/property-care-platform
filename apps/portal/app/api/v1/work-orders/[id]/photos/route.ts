import { photoConfirmBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { confirmPhoto } from "@/lib/reports/service";

/** Confirms an uploaded photo (step 2 after POST /uploads). Returns the report. */
export function POST(request: Request, context: RouteContext<"/api/v1/work-orders/[id]/photos">) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, photoConfirmBodySchema);
    return confirmPhoto(caller, id, body);
  });
}
