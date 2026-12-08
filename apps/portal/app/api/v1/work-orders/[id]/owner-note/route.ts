import { noteBodySchema } from "@pcp/shared";
import { handle, orderId, readBody } from "@/lib/reports/api";
import { saveOwnerNote } from "@/lib/reports/service";

/** The note for the owner (office staff, until published). Returns the report. */
export function PUT(
  request: Request,
  context: RouteContext<"/api/v1/work-orders/[id]/owner-note">,
) {
  return handle(request, async (caller) => {
    const id = orderId((await context.params).id);
    const body = await readBody(request, noteBodySchema);
    return saveOwnerNote(caller, id, body.ownerNote);
  });
}
