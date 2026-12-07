"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { photoMaxEdge, readExifCaptureTime } from "@pcp/shared";
import { buttonVariants } from "@/components/ui/button";
import { format, getMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { confirmPhotoUpload, requestPhotoUpload } from "./actions";

const t = getMessages().properties.inspection;

/**
 * A JPEG of at most photoMaxEdge px, drawn on a canvas (no extra dependency). The browser
 * applies the EXIF orientation when decoding; the result carries no EXIF at all.
 */
async function resize(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, photoMaxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))),
      "image/jpeg",
      0.85,
    ),
  );
}

/**
 * Photos for a room (or the property as a whole) in a draft inspection: the capture time is
 * read from the original's EXIF first, then the resized JPEG goes straight to storage through
 * a signed upload URL, and the server confirms it.
 */
export function PhotoUploader({
  propertyId,
  inspectionId,
  roomId,
}: {
  propertyId: string;
  inspectionId: string;
  roomId: string | null;
}) {
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  async function upload(file: File): Promise<string | null> {
    if (!file.type.startsWith("image/")) return format(t.photos.notImage, { name: file.name });
    let takenAt: string | null;
    let blob: Blob;
    try {
      takenAt = readExifCaptureTime(await file.arrayBuffer());
      blob = await resize(file);
    } catch {
      return format(t.photos.notImage, { name: file.name });
    }
    const failed = format(t.photos.failed, { name: file.name });
    const ticket = await requestPhotoUpload({ propertyId, inspectionId, roomId });
    if (ticket.status !== "ready") return `${failed} ${t.errors[ticket.error]}`;
    try {
      const response = await fetch(ticket.signedUrl, {
        method: "PUT",
        headers: { "content-type": "image/jpeg", "x-upsert": "false" },
        body: blob,
      });
      if (!response.ok) return failed;
    } catch {
      return failed;
    }
    const confirmed = await confirmPhotoUpload({
      propertyId,
      inspectionId,
      roomId,
      photoId: ticket.photoId,
      takenAt,
    });
    if (confirmed.status === "error")
      return `${failed} ${t.errors[confirmed.error ?? "uploadFailed"]}`;
    return null;
  }

  async function onFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const list = [...files];
    const problems: string[] = [];
    setErrors([]);
    setProgress({ done: 0, total: list.length });
    for (const [index, file] of list.entries()) {
      const problem = await upload(file);
      if (problem) problems.push(problem);
      setProgress({ done: index + 1, total: list.length });
    }
    setProgress(null);
    setErrors(problems);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={inputId}
        className={cn(
          buttonVariants({ variant: "secondary" }),
          "w-fit cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus-ring",
          progress && "pointer-events-none opacity-60",
        )}
      >
        {progress
          ? format(t.photos.uploading, {
              done: String(progress.done),
              total: String(progress.total),
            })
          : t.photos.add}
        <input
          ref={input}
          id={inputId}
          type="file"
          accept="image/*"
          multiple
          disabled={progress !== null}
          className="sr-only"
          onChange={(event) => void onFiles(event.target.files)}
        />
      </label>
      {errors.map((message) => (
        <p key={message} role="alert" className="text-body-sm text-danger">
          {message}
        </p>
      ))}
    </div>
  );
}
