import { photoConfirmBodySchema } from "@pcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";
import type { ReportStorage } from "./storage";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("the service role is not used here");
  },
}));

const { confirmPhoto } = await import("./service");

// POST /work-orders/{id}/photos (step 2 of a photo). The field app names the answer by item and
// room; the database function work_order_photo_answer checks them against the order (tested in
// packages/db, field-visit.test.ts) and returns the answer, before Storage is touched.

const tenant = "00000000-0000-4000-8000-000000000001";
const property = "00000000-0000-4000-8000-000000000002";
const order = "00000000-0000-4000-8000-000000000003";
const photo = "00000000-0000-4000-8000-000000000004";
const item = "00000000-0000-4000-8000-000000000005";
const room = "00000000-0000-4000-8000-000000000006";
const answer = "00000000-0000-4000-8000-000000000007";

const session: Session = {
  userId: "00000000-0000-4000-8000-000000000008",
  email: null,
  tenantId: tenant,
  staffRole: "technician",
  aal: "aal2",
};

type Result = { data: unknown; error: { code?: string; message: string } | null };

/** The caller's client: records every table call, rpc and insert; answers from `results`. */
function setup(rpcResult: Result) {
  const log: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  const orderRow = { id: order, property_id: property, status: "in_progress", checklist: [] };
  const query = (table: string) => {
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "then") {
            return (resolve: (value: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(resolve);
          }
          if (name === "maybeSingle") {
            return () =>
              Promise.resolve({ data: table === "work_order" ? orderRow : null, error: null });
          }
          if (name === "insert") {
            return (values: Record<string, unknown>) => {
              log.push(`insert:${table}`);
              inserted.push(values);
              return Promise.resolve({ error: null });
            };
          }
          return () => builder;
        },
      },
    );
    return builder;
  };
  const supabase = {
    from: (table: string) => query(table),
    rpc: (fn: string, args: unknown) => {
      log.push(`rpc:${fn}:${JSON.stringify(args)}`);
      return Promise.resolve(rpcResult);
    },
  };
  const storage: ReportStorage = {
    createSignedUploadUrl: async () => ({ signedUrl: "https://upload" }),
    info: async (path) => (log.push(`info:${path}`), { size: 1000, contentType: "image/jpeg" }),
    remove: async (path) => void log.push(`remove:${path}`),
    viewUrls: async () => new Map(),
  };
  return { caller: { supabase: supabase as never, session, storage }, log, inserted };
}

const body = (input: Record<string, unknown>) =>
  photoConfirmBodySchema.parse({ photoId: photo, ...input });

describe("confirming a photo named by item and room", () => {
  it("finds the answer through the database first, then saves the photo with its position", async () => {
    const { caller, log, inserted } = setup({ data: answer, error: null });
    await confirmPhoto(
      caller,
      order,
      body({
        itemId: item,
        roomId: room,
        takenAt: "2030-01-10T08:00:00Z",
        latitude: 45.1449,
        longitude: 17.2546,
      }),
    );
    const rpcIndex = log.findIndex((l) => l.startsWith("rpc:work_order_photo_answer"));
    expect(log[rpcIndex]).toBe(
      `rpc:work_order_photo_answer:${JSON.stringify({ p_id: order, p_item_id: item, p_room_id: room })}`,
    );
    expect(rpcIndex).toBeLessThan(log.findIndex((l) => l.startsWith("info:")));
    expect(inserted).toEqual([
      expect.objectContaining({
        id: photo,
        work_order_id: order,
        answer_id: answer,
        room_id: room,
        taken_at: "2030-01-10T08:00:00Z",
        latitude: 45.1449,
        longitude: 17.2546,
      }),
    ]);
  });

  it.each([
    ["23514", "The item is not on this work order's checklist", "invalid", 400],
    ["23514", "The room is not part of this property", "invalid", 400],
    ["55000", "Answer the item before adding its photo", "conflict", 409],
    ["P0002", "Work order not found", "not_found", 404],
  ])(
    "a refusal (%s %s) is %s and touches neither Storage nor the photo table",
    async (code, message, expected, status) => {
      const { caller, log, inserted } = setup({ data: null, error: { code, message } });
      await expect(
        confirmPhoto(caller, order, body({ itemId: item, roomId: room })),
      ).rejects.toMatchObject({ code: expected, status });
      expect(log.filter((l) => /^(info|remove):/.test(l))).toEqual([]);
      expect(inserted).toEqual([]);
    },
  );

  it("the portal's answer id still works without asking the database for one", async () => {
    const { caller, log, inserted } = setup({ data: null, error: null });
    await confirmPhoto(caller, order, body({ answerId: answer }));
    expect(log.some((l) => l.startsWith("rpc:"))).toBe(false);
    expect(inserted).toEqual([
      expect.objectContaining({ answer_id: answer, latitude: null, longitude: null }),
    ]);
  });
});
