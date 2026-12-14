"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { readExifCaptureTime } from "@pcp/shared";
import { buttonVariants } from "@/components/ui/button";
import { format, getMessages } from "@/lib/i18n";
import { resizePhoto } from "@/lib/photos/resize";
import type { Report } from "@/lib/reports/service";
import { cn } from "@/lib/utils";
import { confirmReportPhoto, requestReportUpload } from "./actions";

const messages = getMessages();
const t = messages.reports;

/** Thumbnails of report photos; each opens the full photo. */
export function PhotoStrip({ photos }: { photos: Report["photos"] }) {
  if (photos.length === 0) return null;
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
      {photos.map((photo) =>
        photo.url ? (
          <li key={photo.id}>
            <a href={photo.url} target="_blank" rel="noreferrer">
              {/* Signed links expire after ten minutes, so they bypass image optimisation. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.url}
                alt={t.photos.alt}
                loading="lazy"
                className="aspect-square w-full rounded-md bg-surface-sunken object-cover"
              />
            </a>
          </li>
        ) : (
          <li key={photo.id}>
            <p className="flex aspect-square w-full items-center rounded-md bg-surface-sunken p-2 text-caption text-ink-muted">
              {messages.common.photoUnavailable}
            </p>
          </li>
        ),
      )}
    </ul>
  );
}

/**
 * Adds photos to a report, like the inspection's uploader: the EXIF capture time is read from
 * the original, the resized JPEG goes straight to storage through a signed URL, then the server
 * confirms it. The photo id is chosen here, so a retry is the same photo (as in the field app).
 */
export function PhotoAdder({
  workOrderId,
  roomId,
  answerId,
  label,
  multiple = true,
  onUploaded,
}: {
  workOrderId: string;
  roomId: string | null;
  answerId: string | null;
  label?: string;
  multiple?: boolean;
  /** Called with each confirmed photo's id (a meter reading takes its photo this way). */
  onUploaded?: (photoId: string) => void;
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
      blob = await resizePhoto(file);
    } catch {
      return format(t.photos.notImage, { name: file.name });
    }
    const failed = format(t.photos.failed, { name: file.name });
    const photoId = crypto.randomUUID();
    const ticket = await requestReportUpload({ workOrderId, photoId });
    if (ticket.status !== "ready") return `${failed} ${t.errors[ticket.error]}`;
    if (ticket.ticket.signedUrl) {
      try {
        const response = await fetch(ticket.ticket.signedUrl, {
          method: "PUT",
          headers: { "content-type": "image/jpeg", "x-upsert": "true" },
          body: blob,
        });
        if (!response.ok) return failed;
      } catch {
        return failed;
      }
    }
    const confirmed = await confirmReportPhoto(workOrderId, { photoId, roomId, answerId, takenAt });
    if (confirmed.status === "error") return `${failed} ${t.errors[confirmed.error]}`;
    onUploaded?.(photoId);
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
          : (label ?? t.photos.add)}
        <input
          ref={input}
          id={inputId}
          type="file"
          accept="image/*"
          multiple={multiple}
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
