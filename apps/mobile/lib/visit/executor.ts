import { z } from "zod";
import { ApiError, type ApiClient } from "../api/client";
import type { Command } from "./store";

/** A photo file that is no longer on the phone: no retry can help. */
export class LocalFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalFileError";
  }
}

/**
 * Sends a photo file to a signed upload URL (PUT, image/jpeg) and gives back the HTTP status.
 * Throws LocalFileError when the file is gone, and the fetch error when there is no network.
 */
export type PhotoUploader = (fileUri: string, signedUrl: string) => Promise<{ status: number }>;

// Every write returns the whole report; the app needs nothing from it (the order sync reads).
const reportAck = z.object({ workOrder: z.object({ id: z.string(), status: z.string() }) });
const uploadTicket = z.object({ signedUrl: z.string().nullable(), confirmed: z.boolean() });
const urgentCallAck = z.object({ calledOfficeAt: z.string().nullable() });

const orderPath = (orderId: string) => `/api/v1/work-orders/${encodeURIComponent(orderId)}`;

/**
 * Turns one command into its API calls. The command's id is the Idempotency-Key (a photo has
 * two steps, each with its own key). Errors are thrown as they come (ApiError, LocalFileError);
 * the runner decides what they mean for the queue.
 */
export function createCommandExecutor(ports: { api: ApiClient; upload: PhotoUploader }) {
  const { api } = ports;

  async function sendPhoto(command: Extract<Command, { type: "photo" }>) {
    const photo = command.payload;
    const ticket = await api.send("POST", "/api/v1/uploads", uploadTicket, {
      body: { workOrderId: command.orderId, photoId: photo.id },
      idempotencyKey: `${command.id}:upload`,
    });
    if (!ticket.confirmed && ticket.signedUrl) {
      let status: number;
      try {
        ({ status } = await ports.upload(photo.fileUri, ticket.signedUrl));
      } catch (error) {
        if (error instanceof LocalFileError) throw error;
        throw new ApiError(
          "offline",
          null,
          error instanceof Error ? error.message : "Upload failed",
        );
      }
      if (status >= 500 || status === 408 || status === 429) {
        throw new ApiError("server", status, `Photo upload failed (HTTP ${status})`);
      }
      // Any other refusal (e.g. the object exists from an earlier try that was not confirmed):
      // the confirm below checks the object and says what is wrong.
    }
    await api.send("POST", `${orderPath(command.orderId)}/photos`, reportAck, {
      body: {
        photoId: photo.id,
        itemId: photo.itemId,
        roomId: photo.roomId,
        takenAt: photo.takenAt,
        latitude: photo.latitude,
        longitude: photo.longitude,
      },
      idempotencyKey: `${command.id}:confirm`,
    });
  }

  return async function execute(command: Command): Promise<void> {
    const path = orderPath(command.orderId);
    const key = { idempotencyKey: command.id };
    switch (command.type) {
      case "start":
        await api.send("POST", `${path}/start`, reportAck, { ...key, body: command.payload });
        return;
      case "answer":
        await api.send("PUT", `${path}/answers`, reportAck, {
          ...key,
          body: { answers: [command.payload] },
        });
        return;
      case "reading":
        await api.send("PUT", `${path}/meter-readings`, reportAck, {
          ...key,
          body: { readings: [command.payload] },
        });
        return;
      case "photo":
        await sendPhoto(command);
        return;
      case "removePhoto":
        await api.send(
          "DELETE",
          `${path}/photos/${encodeURIComponent(command.payload.photoId)}`,
          reportAck,
          key,
        );
        return;
      case "submit":
        await api.send("POST", `${path}/submit`, reportAck, { ...key, body: command.payload });
        return;
      case "urgentCall":
        // Null when the finding has no alert (e.g. no longer urgent): nothing to record.
        await api.send("POST", `${path}/urgent-call`, urgentCallAck, {
          ...key,
          body: command.payload,
        });
        return;
    }
  };
}
