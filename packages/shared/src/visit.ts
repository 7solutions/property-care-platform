// Field app, visit execution (field app PR 2): rules the app applies on the phone before the
// server does, so the technician sees a problem at once. The server stays the authority.

type Position = { latitude: number; longitude: number };
type MaybePosition = { latitude: number | null; longitude: number | null };

/** FA-11: starting farther than this from the property shows a warning. */
export const startDistanceWarning = 200;

const earthRadiusMeters = 6_371_000;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in metres (haversine). */
export function distanceMeters(a: Position, b: Position): number {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Whether to warn at the start; never when the property or the phone has no position. */
export function startTooFar(property: MaybePosition, phone: Position | null): boolean {
  if (!phone || property.latitude === null || property.longitude === null) return false;
  const here = { latitude: property.latitude, longitude: property.longitude };
  return distanceMeters(here, phone) > startDistanceWarning;
}

type ChecklistItemRule = { id: string; perRoom: boolean; photoRequired: boolean };
type AnswerKey = { itemId: string; roomId: string | null };
type AnswerState = AnswerKey & { result: "ok" | "issue" | "not_possible" };

const keyOf = (a: AnswerKey) => `${a.itemId}/${a.roomId ?? ""}`;

/**
 * What the server's submit_work_order would refuse (migrations 0016, 0029): an answer for every
 * item, in every room for items checked per room, a photo on every answer of a photo-required
 * item unless it could not be checked (FA-21), and a meter photo on every reading (FA-26). Same
 * order as the checklist, then the rooms; readings in the order given.
 */
export function missingForSubmit(
  checklist: readonly ChecklistItemRule[],
  rooms: readonly { id: string }[],
  answers: readonly AnswerState[],
  photos: readonly AnswerKey[],
  readings: readonly { meterId: string; photoId: string | null }[] = [],
): {
  missingAnswers: AnswerKey[];
  missingPhotos: AnswerKey[];
  missingMeterPhotos: { meterId: string }[];
} {
  const answered = new Map(answers.map((a) => [keyOf(a), a]));
  const photographed = new Set(photos.map(keyOf));
  const missingAnswers: AnswerKey[] = [];
  const missingPhotos: AnswerKey[] = [];
  for (const item of checklist) {
    const keys: AnswerKey[] = item.perRoom
      ? rooms.map((room) => ({ itemId: item.id, roomId: room.id }))
      : [{ itemId: item.id, roomId: null }];
    for (const key of keys) {
      const answer = answered.get(keyOf(key));
      if (!answer) {
        missingAnswers.push(key);
      } else if (
        item.photoRequired &&
        answer.result !== "not_possible" &&
        !photographed.has(keyOf(key))
      ) {
        missingPhotos.push(key);
      }
    }
  }
  const missingMeterPhotos = readings
    .filter((reading) => reading.photoId === null)
    .map((reading) => ({ meterId: reading.meterId }));
  return { missingAnswers, missingPhotos, missingMeterPhotos };
}

/** The server accepts 0 to 1440 minutes. */
export const maxTimeSpentMinutes = 1440;

/** FA-40: the suggested time spent, whole minutes since the start, within the server's limits. */
export function defaultTimeSpentMinutes(startedAt: string | null, now: Date): number {
  if (!startedAt) return 0;
  const minutes = Math.round((now.getTime() - new Date(startedAt).getTime()) / 60_000);
  return Math.min(maxTimeSpentMinutes, Math.max(0, minutes));
}

/** FA-22: photos are sent at most this many pixels on the longer side. */
export const photoMaxPixels = 1600;

/** The size to scale a photo to, or null when it is small enough already. */
export function photoResize(
  width: number,
  height: number,
  max: number = photoMaxPixels,
): { width: number; height: number } | null {
  const longer = Math.max(width, height);
  if (longer <= max) return null;
  const scale = max / longer;
  return width >= height
    ? { width: max, height: Math.round(height * scale) }
    : { width: Math.round(width * scale), height: max };
}
