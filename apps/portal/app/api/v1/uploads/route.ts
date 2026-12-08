import { uploadBodySchema } from "@pcp/shared";
import { handle, readBody } from "@/lib/reports/api";
import { requestUpload } from "@/lib/reports/service";

/**
 * Step 1 of a work order photo: a signed upload URL for { workOrderId, photoId } (the photo id
 * is the client's). The device PUTs the JPEG there, then confirms it at
 * POST /work-orders/{id}/photos.
 */
export function POST(request: Request) {
  return handle(request, async (caller) =>
    requestUpload(caller, await readBody(request, uploadBodySchema)),
  );
}
