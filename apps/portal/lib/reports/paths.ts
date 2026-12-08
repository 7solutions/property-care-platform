import { z } from "zod";

const uuid = z.uuid();

type OrderParts = { tenantId: string; propertyId: string; workOrderId: string };

/**
 * Where a work order photo lives in the bucket: {tenant}/{property}/work-orders/{order}/{photo}.jpg.
 * Only the server builds it, from ids it read with the caller's token; the photo id is the
 * client's, so a retried upload goes to the same place.
 */
export function workOrderPhotoPath(parts: OrderParts & { photoId: string }): string {
  for (const id of [parts.tenantId, parts.propertyId, parts.workOrderId, parts.photoId]) {
    uuid.parse(id);
  }
  return `${parts.tenantId}/${parts.propertyId}/work-orders/${parts.workOrderId}/${parts.photoId}.jpg`;
}
