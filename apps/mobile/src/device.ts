import { photoCaptureTime, photoResize } from "@pcp/shared";
import { Directory, File, Paths, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { LocalFileError, type PhotoUploader } from "../lib/visit/executor";

// The phone's own features for a visit: position, camera, the photo file. Checked against the
// SDK 58 docs (expo-location, expo-image-picker, expo-image-manipulator, expo-file-system);
// all of them run in Expo Go.

export type Position = { latitude: number; longitude: number };

/**
 * The phone's position for the start and for photos (FA-11, FA-22), or null when location is
 * not allowed or no fix comes within `timeoutMs` (expo-location has no timeout of its own). A
 * recent last known position (at most 2 minutes, within 100 m) is used first; it is instant.
 */
export async function currentPosition(timeoutMs = 10_000): Promise<Position | null> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== "granted") return null;
    const last = await Location.getLastKnownPositionAsync({
      maxAge: 120_000,
      requiredAccuracy: 100,
    });
    const fix =
      last ??
      (await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
      ]));
    return fix ? { latitude: fix.coords.latitude, longitude: fix.coords.longitude } : null;
  } catch {
    return null;
  }
}

/** Where the resized photos live until the visit is submitted: the app's own documents. */
function photoDirectory(userId: string): Directory {
  const directory = new Directory(Paths.document, "photos", userId);
  directory.create({ intermediates: true, idempotent: true });
  return directory;
}

export type CapturedPhoto = { fileUri: string; takenAt: string };

/** A picture as the camera returned it (ImagePicker asset). */
type Shot = { uri: string; width: number; height: number; exif?: Record<string, unknown> | null };

/**
 * FA-22: the capture time from EXIF (before resizing, which drops EXIF), else now; then at most
 * 1600 px on the longer side as JPEG, written to the app's permanent storage as <photoId>.jpg.
 * Only then does the visit record it and queue the upload.
 */
async function keepPhoto(userId: string, photoId: string, shot: Shot): Promise<CapturedPhoto> {
  const takenAt = photoCaptureTime(shot.exif ?? null, new Date());
  const context = ImageManipulator.manipulate(shot.uri);
  const size = photoResize(shot.width, shot.height);
  if (size) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const target = new File(photoDirectory(userId), `${photoId}.jpg`);
  await new File(saved.uri).move(target, { overwrite: true });
  try {
    const original = new File(shot.uri);
    if (original.exists) original.delete();
  } catch {
    // the camera's own copy lives in the cache; the system clears it
  }
  return { fileUri: target.uri, takenAt };
}

const cameraOptions: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 1,
  exif: true,
};

/**
 * Opens the camera; the kept photo, null when cancelled, or "denied" without camera access.
 */
export async function takePhoto(
  userId: string,
  photoId: string,
): Promise<CapturedPhoto | null | "denied"> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return "denied";
  const result = await ImagePicker.launchCameraAsync(cameraOptions);
  if (result.canceled || !result.assets[0]) return null;
  return keepPhoto(userId, photoId, result.assets[0]);
}

/**
 * Android may stop the app while the camera is open; the picture then comes back on the next
 * start (ImagePicker.getPendingResultAsync). Null when there is none.
 */
export async function pendingPhoto(userId: string, photoId: string): Promise<CapturedPhoto | null> {
  const pending = await ImagePicker.getPendingResultAsync();
  if (!pending || !("assets" in pending) || pending.canceled || !pending.assets?.[0]) return null;
  return keepPhoto(userId, photoId, pending.assets[0]);
}

/** PUTs a kept photo to its signed upload URL (the portal's photo uploader does the same). */
export const uploadPhoto: PhotoUploader = async (fileUri, signedUrl) => {
  const file = new File(fileUri);
  if (!file.exists) throw new LocalFileError("The photo file is missing on this phone");
  const result = await file.upload(signedUrl, {
    httpMethod: "PUT",
    uploadType: UploadType.BINARY_CONTENT,
    headers: { "content-type": "image/jpeg", "x-upsert": "false" },
  });
  return { status: result.status };
};

export async function deletePhotoFile(fileUri: string): Promise<void> {
  const file = new File(fileUri);
  if (file.exists) file.delete();
}
