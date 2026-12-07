import { z } from "zod";

const uuid = z.uuid();

type PathParts = { tenantId: string; propertyId: string; inspectionId: string };

/**
 * Where a photo lives in the bucket: {tenant}/{property}/{inspection}/{photo}.jpg. Only the
 * server builds it, from ids it has checked, so the browser cannot choose where it writes.
 */
export function photoPath(parts: PathParts & { photoId: string }): string {
  const ids = [parts.tenantId, parts.propertyId, parts.inspectionId, parts.photoId];
  for (const id of ids) uuid.parse(id);
  return `${ids.join("/")}.jpg`;
}

/** Does a stored path belong to this tenant's inspection? Checked before removing objects. */
export function isPhotoPathOf(path: string, parts: PathParts): boolean {
  return path.startsWith(`${parts.tenantId}/${parts.propertyId}/${parts.inspectionId}/`);
}

/** How long a signed view link is valid (seconds). */
export const photoViewSeconds = 600;
