import { meterValue, missingForSubmit, type FieldOrderDetail } from "@pcp/shared";
import { z } from "zod";
import type { AnswerDraft, Command, CommandError, PhotoDraft, VisitDraft, Blocked } from "./store";

// What the visit screens show, worked out from the order and the local draft. Pure, so it is
// tested without a phone.

type Checklist = FieldOrderDetail["checklist"];
type Rooms = FieldOrderDetail["rooms"];

export type ChecklistGroup = {
  /** null: the items answered once for the whole property ("Općenito"). */
  roomId: string | null;
  roomName: string | null;
  items: Checklist;
};

/** "Općenito" first (items answered once), then one group per room with the per-room items. */
export function checklistGroups(checklist: Checklist, rooms: Rooms): ChecklistGroup[] {
  const once = checklist.filter((item) => !item.perRoom);
  const perRoom = checklist.filter((item) => item.perRoom);
  const groups: ChecklistGroup[] = [];
  if (once.length > 0) groups.push({ roomId: null, roomName: null, items: once });
  if (perRoom.length > 0) {
    for (const room of rooms) groups.push({ roomId: room.id, roomName: room.name, items: perRoom });
  }
  return groups;
}

const same = (a: string | null, b: string | null) => (a ?? null) === (b ?? null);

export function answerOf(
  draft: VisitDraft | null,
  itemId: string,
  roomId: string | null,
): AnswerDraft | null {
  return draft?.answers.find((a) => a.itemId === itemId && same(a.roomId, roomId)) ?? null;
}

export function photosOf(
  draft: VisitDraft | null,
  itemId: string,
  roomId: string | null,
): PhotoDraft[] {
  return draft?.photos.filter((p) => p.itemId === itemId && same(p.roomId, roomId)) ?? [];
}

/** A meter's value as typed ("1.234,5", "1234.5"); null when it is not a valid reading. */
export function parseReading(text: string): number | null {
  const parsed = meterValue.safeParse(text);
  return parsed.success ? parsed.data : null;
}

export type MissingLine =
  | { kind: "answer" | "photo"; text: string; roomName: string | null }
  /** A reading without its meter photo (FA-26): the meter's label, or its type when unlabelled. */
  | {
      kind: "meterPhoto";
      text: string;
      roomName: null;
      meterType: FieldOrderDetail["meters"][number]["meterType"] | null;
    };

/** What still keeps the report from being sent, as lines to show (same rule as the server). */
export function missingLines(order: FieldOrderDetail, draft: VisitDraft | null): MissingLine[] {
  const photographed = (draft?.photos ?? []).filter((p) => p.itemId !== null) as {
    itemId: string;
    roomId: string | null;
  }[];
  const { missingAnswers, missingPhotos, missingMeterPhotos } = missingForSubmit(
    order.checklist,
    order.rooms,
    draft?.answers ?? [],
    photographed,
    draft?.readings ?? [],
  );
  return [
    ...describeMissing(order, [
      ...missingAnswers.map((key) => ({ ...key, kind: "answer" as const })),
      ...missingPhotos.map((key) => ({ ...key, kind: "photo" as const })),
    ]),
    ...describeMeters(order, missingMeterPhotos),
  ];
}

const keySchema = z.object({ itemId: z.string(), roomId: z.string().nullable().optional() });
const incompleteSchema = z.object({
  missingAnswers: z.array(keySchema).default([]),
  missingPhotos: z.array(keySchema).default([]),
  missingMeterPhotos: z.array(z.object({ meterId: z.string() })).default([]),
});

/** The server's list from a refused submit (422 "incomplete"); null for any other refusal. */
export function serverMissingLines(
  order: FieldOrderDetail,
  error: CommandError | null,
): MissingLine[] | null {
  if (!error || error.status !== 422 || error.code !== "incomplete") return null;
  const parsed = incompleteSchema.safeParse(error.details);
  if (!parsed.success) return null;
  return [
    ...describeMissing(order, [
      ...parsed.data.missingAnswers.map((k) => ({ ...k, kind: "answer" as const })),
      ...parsed.data.missingPhotos.map((k) => ({ ...k, kind: "photo" as const })),
    ]),
    ...describeMeters(order, parsed.data.missingMeterPhotos),
  ];
}

function describeMeters(order: FieldOrderDetail, missing: { meterId: string }[]): MissingLine[] {
  const meters = new Map(order.meters.map((meter) => [meter.id, meter]));
  return missing.map(({ meterId }) => {
    const meter = meters.get(meterId);
    return {
      kind: "meterPhoto" as const,
      text: meter?.label ?? meterId,
      roomName: null,
      meterType: meter?.meterType ?? null,
    };
  });
}

function describeMissing(
  order: FieldOrderDetail,
  keys: { itemId: string; roomId?: string | null; kind: "answer" | "photo" }[],
): MissingLine[] {
  const items = new Map(order.checklist.map((item) => [item.id, item.text]));
  const rooms = new Map(order.rooms.map((room) => [room.id, room.name]));
  return keys.map((key) => ({
    kind: key.kind,
    text: items.get(key.itemId) ?? key.itemId,
    roomName: key.roomId ? (rooms.get(key.roomId) ?? null) : null,
  }));
}

export type SyncState = {
  pending: number;
  failed: Command[];
  /**
   * The order is not the technician's any more ("unassigned": taken away, 403/404) or was
   * cancelled (only then may its data be discarded); null: it is.
   */
  blocked: Blocked | null;
  /** The last submit was accepted; the draft goes once nothing else waits. */
  submitted: boolean;
};

export function syncState(draft: VisitDraft | null, commands: readonly Command[]): SyncState {
  return {
    pending: commands.filter((c) => c.state === "pending").length,
    failed: commands.filter((c) => c.state === "failed"),
    blocked: draft?.blocked ?? null,
    submitted: draft?.submittedAt != null,
  };
}

/** How far the meters are: readings saved on this phone out of the order's meters. */
export function metersDone(order: FieldOrderDetail, draft: VisitDraft | null): number {
  const ids = new Set(order.meters.map((m) => m.id));
  return (draft?.readings ?? []).filter((r) => ids.has(r.meterId)).length;
}

/** Nothing more to change once the report is sent, or while the order is not ours any more. */
export function isLocked(draft: VisitDraft, commands: readonly Command[]): boolean {
  const submitting = commands.some(
    (c) => c.type === "submit" && (c.state === "pending" || c.state === "done"),
  );
  return submitting || draft.submittedAt !== null || draft.blocked !== null;
}
