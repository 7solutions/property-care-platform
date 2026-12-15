import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { ApiError, type ApiClient } from "../api/client";
import { createCommandExecutor, LocalFileError, type PhotoUploader } from "./executor";
import type { Command } from "./store";

type Sent = { method: string; path: string; body: unknown; key: string | undefined };

/** An API client that records writes and answers with `responses[path]` (or a report). */
function fakeApi(responses: Record<string, unknown> = {}, fail?: (path: string) => Error | null) {
  const sent: Sent[] = [];
  const api: ApiClient = {
    get: async () => {
      throw new Error("no reads here");
    },
    send: async <T extends z.ZodType>(
      method: "POST" | "PUT",
      path: string,
      schema: T,
      options?: { body?: unknown; idempotencyKey?: string },
    ) => {
      sent.push({ method, path, body: options?.body, key: options?.idempotencyKey });
      const error = fail?.(path);
      if (error) throw error;
      return schema.parse(
        responses[path] ?? { workOrder: { id: "order-1", status: "in_progress" } },
      ) as z.output<T>;
    },
  };
  return { api, sent };
}

const base = { orderId: "order-1", seq: 1, state: "pending" as const, attempts: 0, error: null };
const order = "/api/v1/work-orders/order-1";

describe("commands become API calls, with the command id as Idempotency-Key", () => {
  it("start, answer, reading and submit", async () => {
    const { api, sent } = fakeApi();
    const execute = createCommandExecutor({ api, upload: vi.fn() });
    const commands: Command[] = [
      { ...base, id: "c1", type: "start", payload: { latitude: 45.1, longitude: 17.2 } },
      {
        ...base,
        id: "c2",
        type: "answer",
        payload: {
          itemId: "i1",
          roomId: null,
          result: "issue",
          note: "Vlaga",
          urgency: "urgent",
          resolvedOnSite: true,
        },
      },
      {
        ...base,
        id: "c3",
        type: "reading",
        payload: {
          id: "r1",
          meterId: "m1",
          value: 12.5,
          photoId: "p1",
          readAt: "2030-01-10T08:00:00Z",
        },
      },
      { ...base, id: "c4", type: "submit", payload: { timeSpentMinutes: 45 } },
    ];
    for (const command of commands) await execute(command);
    expect(sent).toEqual([
      {
        method: "POST",
        path: `${order}/start`,
        body: { latitude: 45.1, longitude: 17.2 },
        key: "c1",
      },
      {
        method: "PUT",
        path: `${order}/answers`,
        body: {
          answers: [
            {
              itemId: "i1",
              roomId: null,
              result: "issue",
              note: "Vlaga",
              urgency: "urgent",
              resolvedOnSite: true,
            },
          ],
        },
        key: "c2",
      },
      {
        method: "PUT",
        path: `${order}/meter-readings`,
        body: {
          readings: [
            { id: "r1", meterId: "m1", value: 12.5, photoId: "p1", readAt: "2030-01-10T08:00:00Z" },
          ],
        },
        key: "c3",
      },
      { method: "POST", path: `${order}/submit`, body: { timeSpentMinutes: 45 }, key: "c4" },
    ]);
  });
});

describe("a photo: signed upload, then confirm by item and room", () => {
  const photo: Command = {
    ...base,
    id: "c5",
    type: "photo",
    payload: {
      id: "photo-1",
      itemId: "i1",
      roomId: "room-1",
      meterId: null,
      fileUri: "file:///doc/photos/photo-1.jpg",
      takenAt: "2030-01-10T08:05:00Z",
      latitude: 45.1,
      longitude: 17.2,
    },
  };
  const ticket = (signedUrl: string | null, confirmed: boolean) => ({
    "/api/v1/uploads": { photoId: "photo-1", signedUrl, confirmed },
  });

  it("asks for an upload URL, uploads the file, then confirms with item, room, time and place", async () => {
    const { api, sent } = fakeApi(ticket("https://storage/upload", false));
    const upload = vi.fn<PhotoUploader>(async () => ({ status: 200 }));
    await createCommandExecutor({ api, upload })(photo);
    expect(upload).toHaveBeenCalledWith("file:///doc/photos/photo-1.jpg", "https://storage/upload");
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/api/v1/uploads",
        body: { workOrderId: "order-1", photoId: "photo-1" },
        key: "c5:upload",
      },
      {
        method: "POST",
        path: `${order}/photos`,
        body: {
          photoId: "photo-1",
          itemId: "i1",
          roomId: "room-1",
          takenAt: "2030-01-10T08:05:00Z",
          latitude: 45.1,
          longitude: 17.2,
        },
        key: "c5:confirm",
      },
    ]);
  });

  it("a meter photo is confirmed without item or room", async () => {
    const { api, sent } = fakeApi(ticket("https://storage/upload", false));
    const meterPhoto = {
      ...photo,
      payload: { ...photo.payload, itemId: null, roomId: null, meterId: "m1" },
    } as Command;
    await createCommandExecutor({ api, upload: async () => ({ status: 200 }) })(meterPhoto);
    expect(sent[1]!.body).toMatchObject({ itemId: null, roomId: null });
  });

  it("already confirmed on the server (a retry): nothing is uploaded again", async () => {
    const { api, sent } = fakeApi(ticket(null, true));
    const upload = vi.fn<PhotoUploader>();
    await createCommandExecutor({ api, upload })(photo);
    expect(upload).not.toHaveBeenCalled();
    expect(sent.map((s) => s.path)).toEqual(["/api/v1/uploads", `${order}/photos`]);
  });

  it("an upload refused as a duplicate (uploaded before, not confirmed) goes on to confirm", async () => {
    const { api, sent } = fakeApi(ticket("https://storage/upload", false));
    await createCommandExecutor({ api, upload: async () => ({ status: 409 }) })(photo);
    expect(sent.map((s) => s.path)).toEqual(["/api/v1/uploads", `${order}/photos`]);
  });

  it("storage trouble or no connection while uploading can be retried; nothing is confirmed", async () => {
    for (const upload of [
      async () => ({ status: 503 }),
      async () => {
        throw new TypeError("Network request failed");
      },
    ] satisfies PhotoUploader[]) {
      const { api, sent } = fakeApi(ticket("https://storage/upload", false));
      const error = await createCommandExecutor({ api, upload })(photo).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).retryable).toBe(true);
      expect(sent.map((s) => s.path)).toEqual(["/api/v1/uploads"]);
    }
  });

  it("a photo file that is gone from the phone fails for good, as a local problem", async () => {
    const { api } = fakeApi(ticket("https://storage/upload", false));
    const upload: PhotoUploader = async () => {
      throw new LocalFileError("The photo file is missing");
    };
    await expect(createCommandExecutor({ api, upload })(photo)).rejects.toBeInstanceOf(
      LocalFileError,
    );
  });
});

describe("the call after an urgent finding", () => {
  it("POST /urgent-call with item, room and when, keyed by the command id", async () => {
    const { api, sent } = fakeApi({
      [`${order}/urgent-call`]: { calledOfficeAt: "2030-01-10T08:05:00.000Z" },
    });
    const execute = createCommandExecutor({ api, upload: vi.fn() });
    await execute({
      ...base,
      id: "c9",
      type: "urgentCall",
      payload: { itemId: "i1", roomId: null, calledAt: "2030-01-10T08:05:00Z" },
    });
    expect(sent).toEqual([
      {
        method: "POST",
        path: `${order}/urgent-call`,
        body: { itemId: "i1", roomId: null, calledAt: "2030-01-10T08:05:00Z" },
        key: "c9",
      },
    ]);
  });

  it("a finding without an alert (no longer urgent) is still a success", async () => {
    const { api } = fakeApi({ [`${order}/urgent-call`]: { calledOfficeAt: null } });
    const execute = createCommandExecutor({ api, upload: vi.fn() });
    await expect(
      execute({
        ...base,
        id: "c9",
        type: "urgentCall",
        payload: { itemId: "i1", roomId: "r1", calledAt: "2030-01-10T08:05:00Z" },
      }),
    ).resolves.toBeUndefined();
  });
});
