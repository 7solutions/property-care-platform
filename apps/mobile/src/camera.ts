import { randomUUID } from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { currentPosition, pendingPhoto, takePhoto, type CapturedPhoto } from "./device";
import { t } from "./services";
import { useVisitService } from "./visit";

export type PhotoFor = { itemId: string | null; roomId: string | null; meterId: string | null };

/**
 * Taking a photo for an answer or a meter. Where it belongs is written to the phone before the
 * camera opens, so a photo Android hands back after it stopped the app still lands in the right
 * place (checked when a visit screen opens). The photo is kept in the app's storage before the
 * visit records it; then the upload is queued.
 */
export function useVisitCamera(orderId: string) {
  const { service, userId } = useVisitService();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const checked = useRef(false);

  const record = useCallback(
    async (photoId: string, target: PhotoFor, photo: CapturedPhoto) => {
      const position = await currentPosition(5_000);
      await service.addPhoto(orderId, {
        id: photoId,
        ...target,
        fileUri: photo.fileUri,
        takenAt: photo.takenAt,
        latitude: position?.latitude ?? null,
        longitude: position?.longitude ?? null,
      });
    },
    [service, orderId],
  );

  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    void (async () => {
      try {
        const target = await service.cameraTarget();
        if (!target || target.orderId !== orderId) return;
        try {
          const photo = await pendingPhoto(userId, target.photoId);
          if (photo) await record(target.photoId, target, photo);
        } catch {
          Alert.alert(t.visit.photoFailed);
        }
        await service.clearCameraTarget();
      } catch {
        // the camera target is only a help after Android stopped the app
      }
    })();
  }, [service, userId, orderId, record]);

  const take = useCallback(
    async (key: string, target: PhotoFor) => {
      const photoId = randomUUID();
      setBusyKey(key);
      try {
        await service.setCameraTarget({ orderId, photoId, ...target });
        const photo = await takePhoto(userId, photoId);
        if (photo === "denied") Alert.alert(t.visit.cameraDenied);
        else if (photo) await record(photoId, target, photo);
        return photo && photo !== "denied" ? photoId : null;
      } catch {
        Alert.alert(t.visit.photoFailed);
        return null;
      } finally {
        await service.clearCameraTarget().catch(() => undefined);
        setBusyKey(null);
      }
    },
    [service, userId, orderId, record],
  );

  return { take, busyKey };
}
