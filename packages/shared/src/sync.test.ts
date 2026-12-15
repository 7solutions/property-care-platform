import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  commandRoute,
  idempotencyKeySchema,
  rejectionReasons,
  syncBatchSchema,
  syncCommandTypes,
  syncQuerySchema,
  syncResponseSchema,
} from "./sync";

const order = "00000000-0000-4000-8000-000000000003";
const photo = "00000000-0000-4000-8000-000000000004";
const key = "6f1c2b9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

describe("Idempotency-Key", () => {
  it("1 to 255 visible ASCII characters", () => {
    for (const ok of [key, "a", "k".repeat(255), "cmd:42/answers"]) {
      expect(idempotencyKeySchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of ["", "k".repeat(256), "with space", "tab\there", "čšž", 42, null]) {
      expect(idempotencyKeySchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("the commands of the sync batch", () => {
  it("each command is the request of one single endpoint, with the same method and path", () => {
    expect(syncCommandTypes).toEqual([
      "start",
      "answers",
      "meterReadings",
      "photo",
      "removePhoto",
      "submit",
      "urgentCall",
    ]);
    expect(commandRoute({ type: "start", workOrderId: order })).toEqual({
      method: "POST",
      path: `/api/v1/work-orders/${order}/start`,
    });
    expect(commandRoute({ type: "answers", workOrderId: order })).toEqual({
      method: "PUT",
      path: `/api/v1/work-orders/${order}/answers`,
    });
    expect(commandRoute({ type: "meterReadings", workOrderId: order })).toEqual({
      method: "PUT",
      path: `/api/v1/work-orders/${order}/meter-readings`,
    });
    expect(commandRoute({ type: "photo", workOrderId: order })).toEqual({
      method: "POST",
      path: `/api/v1/work-orders/${order}/photos`,
    });
    expect(commandRoute({ type: "removePhoto", workOrderId: order, photoId: photo })).toEqual({
      method: "DELETE",
      path: `/api/v1/work-orders/${order}/photos/${photo}`,
    });
    expect(commandRoute({ type: "submit", workOrderId: order })).toEqual({
      method: "POST",
      path: `/api/v1/work-orders/${order}/submit`,
    });
    expect(commandRoute({ type: "urgentCall", workOrderId: order })).toEqual({
      method: "POST",
      path: `/api/v1/work-orders/${order}/urgent-call`,
    });
  });

  it("a batch has 1 to 50 commands, each with its key, type and order; the body is the endpoint's", () => {
    const command = { id: key, type: "answers", workOrderId: order, body: { answers: [] } };
    expect(syncBatchSchema.safeParse({ commands: [command] }).success).toBe(true);
    expect(
      syncBatchSchema.safeParse({ commands: Array.from({ length: 50 }, () => command) }).success,
    ).toBe(true);
    expect(syncBatchSchema.safeParse({ commands: [] }).success).toBe(false);
    expect(
      syncBatchSchema.safeParse({ commands: Array.from({ length: 51 }, () => command) }).success,
    ).toBe(false);
    for (const bad of [
      { ...command, id: "" },
      { ...command, type: "publish" },
      { ...command, type: "uploads" },
      { ...command, workOrderId: "not-a-uuid" },
      { ...command, type: "removePhoto" },
      { ...command, type: "removePhoto", photoId: "nope" },
    ]) {
      expect(syncBatchSchema.safeParse({ commands: [bad] }).success).toBe(false);
    }
    // The body is checked by the endpoint's own schema when the command runs, not here.
    const parsed = syncBatchSchema.parse({
      commands: [
        { id: "a", type: "submit", workOrderId: order },
        { id: "b", type: "removePhoto", workOrderId: order, photoId: photo },
        { id: "c", type: "answers", workOrderId: order, body: { anything: 1 } },
      ],
    });
    expect(parsed.commands.map((c) => c.body)).toEqual([undefined, undefined, { anything: 1 }]);
  });
});

describe("canonical JSON (the body hash of a key)", () => {
  it("ignores the order of object keys but not of arrays; leaves out undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [2, 1] }, b: 1 }),
    );
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
    expect(canonicalJson(undefined)).toBe(canonicalJson({}));
    expect(canonicalJson({ a: "x", n: 1.5, t: true })).toBe('{"a":"x","n":1.5,"t":true}');
  });
});

describe("GET /api/v1/sync", () => {
  it("since is an instant; held is a comma list of at most 200 order ids", () => {
    expect(syncQuerySchema.parse({})).toEqual({ since: null, held: [] });
    expect(
      syncQuerySchema.parse({ since: "2026-12-15T08:00:00.000Z", held: `${order},${photo}` }),
    ).toEqual({ since: "2026-12-15T08:00:00.000Z", held: [order, photo] });
    expect(syncQuerySchema.parse({ held: "" }).held).toEqual([]);
    expect(syncQuerySchema.safeParse({ since: "yesterday" }).success).toBe(false);
    expect(syncQuerySchema.safeParse({ held: "nope" }).success).toBe(false);
    expect(
      syncQuerySchema.safeParse({ held: Array.from({ length: 201 }, () => order).join(",") })
        .success,
    ).toBe(false);
  });

  it("the answer: a cursor, every assigned order's version, changed details, cancelled ids", () => {
    const answer = {
      cursor: "2026-12-15T08:00:00.000Z",
      assigned: [{ id: order, updatedAt: "2026-12-15T07:00:00.000Z" }],
      changed: [],
      more: false,
      cancelled: [photo],
    };
    expect(syncResponseSchema.parse(answer)).toEqual(answer);
    expect(syncResponseSchema.safeParse({ ...answer, cancelled: ["x"] }).success).toBe(false);
  });
});

describe("rejection reasons", () => {
  it("are unique snake_case codes the app translates", () => {
    expect(new Set(rejectionReasons).size).toBe(rejectionReasons.length);
    for (const reason of rejectionReasons) expect(reason).toMatch(/^[a-z]+(_[a-z]+)*$/);
    for (const reason of [
      "work_order_not_found",
      "not_in_progress",
      "item_not_on_checklist",
      "room_not_on_property",
      "answer_first",
      "incomplete",
      "photo_not_found",
      "not_own_photo",
      "idempotency_key_reused",
      "earlier_command_failed",
    ]) {
      expect(rejectionReasons).toContain(reason);
    }
  });
});
