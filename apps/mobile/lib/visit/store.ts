import type { AnswerResult, FindingUrgency, MeterWarning } from "@pcp/shared";
import type { ApiErrorKind } from "../api/client";
import type { SqlDb, SqlValue } from "./sql";

// The visit in progress on this phone (FA-24: it survives closing the app) and the commands
// that carry it to the server. Every change is written in one transaction: the draft row the
// screens show, and a command with an id made on the phone. Nothing here talks to the network.

export type AnswerDraft = {
  itemId: string;
  roomId: string | null;
  result: AnswerResult;
  note: string | null;
  urgency: FindingUrgency | null;
  resolvedOnSite: boolean;
};

export type ReadingDraft = {
  id: string;
  meterId: string;
  value: number;
  photoId: string | null;
  readAt: string;
  /** Shown at once on the phone (FA-26); the server decides again. */
  warning: MeterWarning | null;
};

export type PhotoDraft = {
  id: string;
  itemId: string | null;
  roomId: string | null;
  meterId: string | null;
  /** The resized copy in the app's own storage; null for photos taken on another device. */
  fileUri: string | null;
  takenAt: string;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
};

export type VisitDraft = {
  orderId: string;
  startedAt: string | null;
  startLatitude: number | null;
  startLongitude: number | null;
  timeSpentMinutes: number | null;
  submittedAt: string | null;
  /**
   * The queue for the order is stopped: "unassigned" (the server refused it with 403/404, or
   * sync no longer lists it) or "cancelled" (sync says the office cancelled it). The data is
   * kept; it is sent when the order is assigned back. Only a cancelled order's data may be
   * discarded, by the technician, after a confirmation.
   */
  blocked: Blocked | null;
  answers: AnswerDraft[];
  readings: ReadingDraft[];
  photos: PhotoDraft[];
};

export type Blocked = "unassigned" | "cancelled";

export type CommandType =
  "start" | "answer" | "reading" | "photo" | "removePhoto" | "submit" | "urgentCall";
/** "superseded": a failed command replaced by a newer one for the same thing (closed). */
export type CommandState = "pending" | "done" | "failed" | "superseded";

/** Why a command failed for good; shown to the technician. */
export type CommandError = {
  kind: ApiErrorKind | "file";
  status: number | null;
  code: string | null;
  /** The server's rejection reason (rejectionReasons in @pcp/shared), translated on screen. */
  reason: string | null;
  message: string;
  details: unknown;
};

/** Errors stored before field app PR 3b have no reason. */
const storedError = (json: string): CommandError => {
  const parsed = JSON.parse(json) as Omit<CommandError, "reason"> & { reason?: string | null };
  return { ...parsed, reason: parsed.reason ?? null };
};

export type StartPayload = { latitude: number | null; longitude: number | null };
export type AnswerPayload = AnswerDraft;
export type ReadingPayload = Omit<ReadingDraft, "warning">;
export type PhotoPayload = Omit<PhotoDraft, "createdAt" | "fileUri"> & { fileUri: string };
export type SubmitPayload = { timeSpentMinutes: number };
export type RemovePhotoPayload = { photoId: string };
/** The technician tapped "Pozovi kancelariju" after an urgent finding (FA-32), at calledAt. */
export type UrgentCallPayload = { itemId: string; roomId: string | null; calledAt: string };

type Payloads = {
  start: StartPayload;
  answer: AnswerPayload;
  reading: ReadingPayload;
  photo: PhotoPayload;
  removePhoto: RemovePhotoPayload;
  submit: SubmitPayload;
  urgentCall: UrgentCallPayload;
};

export type Command = {
  [K in CommandType]: {
    id: string;
    orderId: string;
    seq: number;
    type: K;
    payload: Payloads[K];
    state: CommandState;
    attempts: number;
    error: CommandError | null;
  };
}[CommandType];

export type Unsent = { pending: number; failed: number };

/** Where the photo the camera is taking belongs (kept while the camera is open). */
export type CameraTarget = {
  orderId: string;
  photoId: string;
  itemId: string | null;
  roomId: string | null;
  meterId: string | null;
};

type CommandRow = {
  id: string;
  order_id: string;
  seq: number;
  type: CommandType;
  payload: string;
  state: CommandState;
  attempts: number;
  error: string | null;
};

const toCommand = (row: CommandRow): Command =>
  ({
    id: row.id,
    orderId: row.order_id,
    seq: row.seq,
    type: row.type,
    payload: JSON.parse(row.payload),
    state: row.state,
    attempts: row.attempts,
    error: row.error ? storedError(row.error) : null,
  }) as Command;

const room = (roomId: string | null) => roomId ?? "";
const fromRoom = (value: string | null) => (value ? value : null);

export type VisitStore = ReturnType<typeof createVisitStore>;

/** The store for one signed-in user; every query is limited to `userId`. */
export function createVisitStore(db: SqlDb, userId: string, now: () => Date = () => new Date()) {
  const stamp = () => now().toISOString();

  async function enqueue<K extends CommandType>(
    tx: SqlDb,
    orderId: string,
    id: string,
    type: K,
    payload: Payloads[K],
  ) {
    const at = stamp();
    await tx.run(
      `INSERT INTO command (user_id, id, order_id, seq, type, payload, state, created_at, updated_at)
       VALUES (?, ?, ?, (SELECT coalesce(max(seq), 0) + 1 FROM command WHERE user_id = ?), ?, ?, 'pending', ?, ?)`,
      [userId, id, orderId, userId, type, JSON.stringify(payload), at, at],
    );
  }

  /**
   * A new command for the same answer, reading or submit closes the older failed ones, so a
   * fixed mistake does not stay "unsent". Pending commands are left alone: their order matters.
   */
  async function supersedeFailed(
    tx: SqlDb,
    orderId: string,
    type: CommandType,
    match = "",
    params: SqlValue[] = [],
  ) {
    await tx.run(
      `UPDATE command SET state = 'superseded', updated_at = ?
        WHERE user_id = ? AND order_id = ? AND type = ? AND state = 'failed'${match}`,
      [stamp(), userId, orderId, type, ...params],
    );
  }

  async function touch(tx: SqlDb, orderId: string) {
    await tx.run("UPDATE visit SET updated_at = ? WHERE user_id = ? AND order_id = ?", [
      stamp(),
      userId,
      orderId,
    ]);
  }

  /** Deletes the draft and its commands; returns its photo files (removed ones included). */
  async function removeVisit(tx: SqlDb, orderId: string): Promise<string[]> {
    const files = await tx.all<{ file_uri: string }>(
      "SELECT file_uri FROM visit_photo WHERE user_id = ? AND order_id = ? AND file_uri IS NOT NULL",
      [userId, orderId],
    );
    for (const table of ["command", "visit_photo", "visit_reading", "visit_answer", "visit"]) {
      await tx.run(`DELETE FROM ${table} WHERE user_id = ? AND order_id = ?`, [userId, orderId]);
    }
    return files.map((f) => f.file_uri);
  }

  async function requireVisit(tx: SqlDb, orderId: string) {
    const row = await tx.first<{ order_id: string }>(
      "SELECT order_id FROM visit WHERE user_id = ? AND order_id = ?",
      [userId, orderId],
    );
    if (!row) throw new Error("The visit has not been started on this phone");
  }

  return {
    userId,

    async getVisit(orderId: string): Promise<VisitDraft | null> {
      const visit = await db.first<{
        started_at: string | null;
        start_latitude: number | null;
        start_longitude: number | null;
        time_spent_minutes: number | null;
        submitted_at: string | null;
        blocked: string | null;
      }>("SELECT * FROM visit WHERE user_id = ? AND order_id = ?", [userId, orderId]);
      if (!visit) return null;
      const params = [userId, orderId];
      const answers = await db.all<{
        item_id: string;
        room_id: string;
        result: AnswerResult;
        note: string | null;
        urgency: FindingUrgency | null;
        resolved_on_site: number;
      }>(
        "SELECT * FROM visit_answer WHERE user_id = ? AND order_id = ? ORDER BY item_id, room_id",
        params,
      );
      const readings = await db.all<{
        id: string;
        meter_id: string;
        value: string;
        photo_id: string | null;
        read_at: string;
        warning: MeterWarning | null;
      }>(
        "SELECT * FROM visit_reading WHERE user_id = ? AND order_id = ? ORDER BY meter_id",
        params,
      );
      const photos = await db.all<{
        id: string;
        item_id: string | null;
        room_id: string | null;
        meter_id: string | null;
        file_uri: string | null;
        taken_at: string;
        latitude: number | null;
        longitude: number | null;
        created_at: string;
      }>(
        "SELECT * FROM visit_photo WHERE user_id = ? AND order_id = ? AND removed_at IS NULL ORDER BY created_at, id",
        params,
      );
      return {
        orderId,
        startedAt: visit.started_at,
        startLatitude: visit.start_latitude,
        startLongitude: visit.start_longitude,
        timeSpentMinutes: visit.time_spent_minutes,
        submittedAt: visit.submitted_at,
        blocked:
          visit.blocked === "unassigned" || visit.blocked === "cancelled" ? visit.blocked : null,
        answers: answers.map((a) => ({
          itemId: a.item_id,
          roomId: fromRoom(a.room_id),
          result: a.result,
          note: a.note,
          urgency: a.urgency,
          resolvedOnSite: a.resolved_on_site === 1,
        })),
        readings: readings.map((r) => ({
          id: r.id,
          meterId: r.meter_id,
          value: Number(r.value),
          photoId: r.photo_id,
          readAt: r.read_at,
          warning: r.warning,
        })),
        photos: photos.map((p) => ({
          id: p.id,
          itemId: p.item_id,
          roomId: fromRoom(p.room_id),
          meterId: p.meter_id,
          fileUri: p.file_uri,
          takenAt: p.taken_at,
          latitude: p.latitude,
          longitude: p.longitude,
          createdAt: p.created_at,
        })),
      };
    },

    /** Starts the visit on this phone (FA-11); a second start of the same order does nothing. */
    async start(
      orderId: string,
      commandId: string,
      start: { startedAt: string; latitude: number | null; longitude: number | null },
    ): Promise<void> {
      await db.transaction(async (tx) => {
        const existing = await tx.first(
          "SELECT 1 AS x FROM visit WHERE user_id = ? AND order_id = ?",
          [userId, orderId],
        );
        if (existing) return;
        await tx.run(
          `INSERT INTO visit (user_id, order_id, started_at, start_latitude, start_longitude, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [userId, orderId, start.startedAt, start.latitude, start.longitude, stamp()],
        );
        await enqueue(tx, orderId, commandId, "start", {
          latitude: start.latitude,
          longitude: start.longitude,
        });
      });
    },

    /**
     * A visit already in progress on the server (started on another phone, or this app was
     * reinstalled): its saved state becomes the local draft, without commands.
     */
    async adopt(
      orderId: string,
      state: {
        startedAt: string | null;
        answers: AnswerDraft[];
        readings: ReadingDraft[];
        photos: Omit<PhotoDraft, "fileUri">[];
      },
    ): Promise<void> {
      await db.transaction(async (tx) => {
        const existing = await tx.first(
          "SELECT 1 AS x FROM visit WHERE user_id = ? AND order_id = ?",
          [userId, orderId],
        );
        if (existing) return;
        const at = stamp();
        await tx.run(
          "INSERT INTO visit (user_id, order_id, started_at, updated_at) VALUES (?, ?, ?, ?)",
          [userId, orderId, state.startedAt, at],
        );
        for (const a of state.answers) {
          await tx.run(
            `INSERT INTO visit_answer (user_id, order_id, item_id, room_id, result, note, urgency, resolved_on_site, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              userId,
              orderId,
              a.itemId,
              room(a.roomId),
              a.result,
              a.note,
              a.urgency,
              a.resolvedOnSite ? 1 : 0,
              at,
            ],
          );
        }
        for (const r of state.readings) {
          await tx.run(
            `INSERT INTO visit_reading (user_id, order_id, id, meter_id, value, photo_id, read_at, warning, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [userId, orderId, r.id, r.meterId, String(r.value), r.photoId, r.readAt, r.warning, at],
          );
        }
        for (const p of state.photos) {
          await tx.run(
            `INSERT INTO visit_photo (user_id, order_id, id, item_id, room_id, meter_id, file_uri, taken_at, latitude, longitude, created_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
            [
              userId,
              orderId,
              p.id,
              p.itemId,
              p.roomId,
              p.meterId,
              p.takenAt,
              p.latitude,
              p.longitude,
              p.createdAt,
            ],
          );
        }
      });
    },

    async saveAnswer(orderId: string, commandId: string, answer: AnswerDraft): Promise<void> {
      await db.transaction(async (tx) => {
        await requireVisit(tx, orderId);
        await tx.run(
          `INSERT INTO visit_answer (user_id, order_id, item_id, room_id, result, note, urgency, resolved_on_site, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, order_id, item_id, room_id) DO UPDATE SET
             result = excluded.result, note = excluded.note, urgency = excluded.urgency,
             resolved_on_site = excluded.resolved_on_site, updated_at = excluded.updated_at`,
          [
            userId,
            orderId,
            answer.itemId,
            room(answer.roomId),
            answer.result,
            answer.note,
            answer.urgency,
            answer.resolvedOnSite ? 1 : 0,
            stamp(),
          ],
        );
        await supersedeFailed(
          tx,
          orderId,
          "answer",
          " AND json_extract(payload, '$.itemId') = ? AND coalesce(json_extract(payload, '$.roomId'), '') = ?",
          [answer.itemId, room(answer.roomId)],
        );
        await enqueue(tx, orderId, commandId, "answer", answer);
        await touch(tx, orderId);
      });
    },

    async addPhoto(orderId: string, commandId: string, photo: PhotoPayload): Promise<void> {
      await db.transaction(async (tx) => {
        await requireVisit(tx, orderId);
        await tx.run(
          `INSERT INTO visit_photo (user_id, order_id, id, item_id, room_id, meter_id, file_uri, taken_at, latitude, longitude, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            orderId,
            photo.id,
            photo.itemId,
            photo.roomId,
            photo.meterId,
            photo.fileUri,
            photo.takenAt,
            photo.latitude,
            photo.longitude,
            stamp(),
          ],
        );
        await enqueue(tx, orderId, commandId, "photo", photo);
        await touch(tx, orderId);
      });
    },

    /**
     * Removes one of the technician's photos before submit: hidden at once, taken off its
     * meter reading (as the server does), and DELETE is queued after the photo's own upload.
     * The row and its file stay until the visit is finished or discarded.
     */
    async removePhoto(orderId: string, commandId: string, photoId: string): Promise<void> {
      await db.transaction(async (tx) => {
        await requireVisit(tx, orderId);
        await tx.run(
          "UPDATE visit_photo SET removed_at = ? WHERE user_id = ? AND order_id = ? AND id = ? AND removed_at IS NULL",
          [stamp(), userId, orderId, photoId],
        );
        await tx.run(
          "UPDATE visit_reading SET photo_id = NULL, updated_at = ? WHERE user_id = ? AND order_id = ? AND photo_id = ?",
          [stamp(), userId, orderId, photoId],
        );
        await enqueue(tx, orderId, commandId, "removePhoto", { photoId });
        await touch(tx, orderId);
      });
    },

    /** One reading per meter and visit: saving again keeps the reading's id. */
    async saveReading(orderId: string, commandId: string, reading: ReadingDraft): Promise<void> {
      await db.transaction(async (tx) => {
        await requireVisit(tx, orderId);
        await tx.run(
          `INSERT INTO visit_reading (user_id, order_id, id, meter_id, value, photo_id, read_at, warning, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, order_id, meter_id) DO UPDATE SET
             value = excluded.value, photo_id = excluded.photo_id, read_at = excluded.read_at,
             warning = excluded.warning, updated_at = excluded.updated_at`,
          [
            userId,
            orderId,
            reading.id,
            reading.meterId,
            String(reading.value),
            reading.photoId,
            reading.readAt,
            reading.warning,
            stamp(),
          ],
        );
        const saved = await tx.first<{ id: string }>(
          "SELECT id FROM visit_reading WHERE user_id = ? AND order_id = ? AND meter_id = ?",
          [userId, orderId, reading.meterId],
        );
        await supersedeFailed(
          tx,
          orderId,
          "reading",
          " AND json_extract(payload, '$.meterId') = ?",
          [reading.meterId],
        );
        const { warning: _warning, ...payload } = reading;
        await enqueue(tx, orderId, commandId, "reading", { ...payload, id: saved!.id });
        await touch(tx, orderId);
      });
    },

    /** The order detail as last read (no access details are ever part of it). */
    async saveOrderSnapshot(orderId: string, order: unknown): Promise<void> {
      await db.run("UPDATE visit SET order_json = ? WHERE user_id = ? AND order_id = ?", [
        JSON.stringify(order),
        userId,
        orderId,
      ]);
    },

    async orderSnapshot(orderId: string): Promise<unknown> {
      const row = await db.first<{ order_json: string | null }>(
        "SELECT order_json FROM visit WHERE user_id = ? AND order_id = ?",
        [userId, orderId],
      );
      return row?.order_json ? (JSON.parse(row.order_json) as unknown) : null;
    },

    async setCameraTarget(target: CameraTarget): Promise<void> {
      await db.run(
        `INSERT INTO camera_target (user_id, order_id, photo_id, item_id, room_id, meter_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET order_id = excluded.order_id, photo_id = excluded.photo_id,
           item_id = excluded.item_id, room_id = excluded.room_id, meter_id = excluded.meter_id,
           created_at = excluded.created_at`,
        [
          userId,
          target.orderId,
          target.photoId,
          target.itemId,
          target.roomId,
          target.meterId,
          stamp(),
        ],
      );
    },

    async cameraTarget(): Promise<CameraTarget | null> {
      const row = await db.first<{
        order_id: string;
        photo_id: string;
        item_id: string | null;
        room_id: string | null;
        meter_id: string | null;
      }>("SELECT * FROM camera_target WHERE user_id = ?", [userId]);
      return row
        ? {
            orderId: row.order_id,
            photoId: row.photo_id,
            itemId: row.item_id,
            roomId: row.room_id,
            meterId: row.meter_id,
          }
        : null;
    },

    async clearCameraTarget(): Promise<void> {
      await db.run("DELETE FROM camera_target WHERE user_id = ?", [userId]);
    },

    /**
     * Records the call to the office after an urgent finding. Queued after the answer that
     * raised the alert, so the server finds it; nothing in the draft changes.
     */
    async recordUrgentCall(
      orderId: string,
      commandId: string,
      call: UrgentCallPayload,
    ): Promise<void> {
      await db.transaction(async (tx) => {
        await requireVisit(tx, orderId);
        await enqueue(tx, orderId, commandId, "urgentCall", call);
      });
    },

    async setTimeSpent(orderId: string, minutes: number): Promise<void> {
      await db.run(
        "UPDATE visit SET time_spent_minutes = ?, updated_at = ? WHERE user_id = ? AND order_id = ?",
        [minutes, stamp(), userId, orderId],
      );
    },

    async submit(orderId: string, commandId: string, timeSpentMinutes: number): Promise<void> {
      await db.transaction(async (tx) => {
        await requireVisit(tx, orderId);
        await tx.run(
          "UPDATE visit SET time_spent_minutes = ?, updated_at = ? WHERE user_id = ? AND order_id = ?",
          [timeSpentMinutes, stamp(), userId, orderId],
        );
        await supersedeFailed(tx, orderId, "submit");
        await enqueue(tx, orderId, commandId, "submit", { timeSpentMinutes });
      });
    },

    /** Pending commands in the order they were made. */
    async pendingCommands(): Promise<Command[]> {
      const rows = await db.all<CommandRow>(
        "SELECT * FROM command WHERE user_id = ? AND state = 'pending' ORDER BY seq",
        [userId],
      );
      return rows.map(toCommand);
    },

    /** The command failed a try a moment ago and its waiting time is not over yet. */
    async waiting(commandId: string): Promise<boolean> {
      const row = await db.first<{ next_attempt_at: string | null }>(
        "SELECT next_attempt_at FROM command WHERE user_id = ? AND id = ?",
        [userId, commandId],
      );
      return row?.next_attempt_at != null && row.next_attempt_at > stamp();
    },

    async commandsOf(orderId: string): Promise<Command[]> {
      const rows = await db.all<CommandRow>(
        "SELECT * FROM command WHERE user_id = ? AND order_id = ? ORDER BY seq",
        [userId, orderId],
      );
      return rows.map(toCommand);
    },

    async markDone(commandId: string): Promise<void> {
      await db.run(
        "UPDATE command SET state = 'done', error = NULL, next_attempt_at = NULL, updated_at = ? WHERE user_id = ? AND id = ?",
        [stamp(), userId, commandId],
      );
    },

    async markFailed(commandId: string, error: CommandError): Promise<void> {
      await db.run(
        "UPDATE command SET state = 'failed', attempts = attempts + 1, error = ?, updated_at = ? WHERE user_id = ? AND id = ?",
        [JSON.stringify(error), stamp(), userId, commandId],
      );
    },

    /**
     * A try that may succeed later (offline, server trouble): stays pending. With a delay, the
     * timer leaves it alone until then (runner.ts, retryDelayMs).
     */
    async markAttempt(
      commandId: string,
      error: CommandError,
      delayMs?: (attempts: number) => number,
    ): Promise<void> {
      // One statement, no transaction: a screen may be writing in its own one meanwhile. Only
      // the queue (one run at a time) changes attempts, so reading it first is safe.
      const row = await db.first<{ attempts: number }>(
        "SELECT attempts FROM command WHERE user_id = ? AND id = ?",
        [userId, commandId],
      );
      const attempts = (row?.attempts ?? 0) + 1;
      const next = delayMs ? new Date(now().getTime() + delayMs(attempts)).toISOString() : null;
      await db.run(
        "UPDATE command SET attempts = ?, error = ?, next_attempt_at = ?, updated_at = ? WHERE user_id = ? AND id = ?",
        [attempts, JSON.stringify(error), next, stamp(), userId, commandId],
      );
    },

    async setBlocked(orderId: string, blocked: Blocked | null): Promise<void> {
      await db.run(
        "UPDATE visit SET blocked = ?, updated_at = ? WHERE user_id = ? AND order_id = ?",
        [blocked, stamp(), userId, orderId],
      );
    },

    /** Orders this phone holds a visit of (sent or not): sync asks the server about them. */
    async heldOrders(): Promise<{ orderId: string; blocked: Blocked | null }[]> {
      const rows = await db.all<{ order_id: string; blocked: string | null }>(
        "SELECT order_id, blocked FROM visit WHERE user_id = ? ORDER BY updated_at DESC",
        [userId],
      );
      return rows.map((row) => ({
        orderId: row.order_id,
        blocked: row.blocked === "unassigned" || row.blocked === "cancelled" ? row.blocked : null,
      }));
    },

    async blockedOrders(): Promise<Set<string>> {
      const rows = await db.all<{ order_id: string }>(
        "SELECT order_id FROM visit WHERE user_id = ? AND blocked IS NOT NULL",
        [userId],
      );
      return new Set(rows.map((r) => r.order_id));
    },

    async markSubmitted(orderId: string): Promise<void> {
      await db.run(
        "UPDATE visit SET submitted_at = ?, updated_at = ? WHERE user_id = ? AND order_id = ?",
        [stamp(), stamp(), userId, orderId],
      );
    },

    /**
     * "Try again": unblocks the order (or every order) and puts its failed commands back in
     * the queue, in their original order. Nothing is deleted.
     */
    async retry(orderId?: string): Promise<void> {
      await db.transaction(async (tx) => {
        const scope = orderId ? " AND order_id = ?" : "";
        const params: SqlValue[] = orderId ? [userId, orderId] : [userId];
        await tx.run(`UPDATE visit SET blocked = NULL WHERE user_id = ?${scope}`, params);
        await tx.run(
          `UPDATE command SET state = 'pending' WHERE user_id = ? AND state = 'failed'${scope}`,
          params,
        );
      });
    },

    /** What has not reached the server yet; sign-out is refused while anything is left. */
    async unsent(orderId?: string): Promise<Unsent> {
      const scope = orderId ? " AND order_id = ?" : "";
      const params: SqlValue[] = orderId ? [userId, orderId] : [userId];
      const row = await db.first<{ pending: number | null; failed: number | null }>(
        `SELECT sum(CASE WHEN state = 'pending' THEN 1 ELSE 0 END) AS pending,
                sum(CASE WHEN state = 'failed' THEN 1 ELSE 0 END) AS failed
           FROM command WHERE user_id = ?${scope}`,
        params,
      );
      return { pending: row?.pending ?? 0, failed: row?.failed ?? 0 };
    },

    /**
     * "Odbaci lokalne podatke": only for an order the server reported cancelled. Removes the
     * draft and its commands and returns the photo files to delete; null when refused.
     */
    async discard(orderId: string): Promise<string[] | null> {
      return db.transaction(async (tx) => {
        const visit = await tx.first<{ blocked: string | null }>(
          "SELECT blocked FROM visit WHERE user_id = ? AND order_id = ?",
          [userId, orderId],
        );
        if (visit?.blocked !== "cancelled") return null;
        return removeVisit(tx, orderId);
      });
    },

    /**
     * After the server accepted the submit and every command of the order is done: the draft
     * and its commands are removed; returns the photo files to delete. Refuses otherwise.
     */
    async finish(orderId: string): Promise<string[]> {
      return db.transaction(async (tx) => {
        const visit = await tx.first<{ submitted_at: string | null }>(
          "SELECT submitted_at FROM visit WHERE user_id = ? AND order_id = ?",
          [userId, orderId],
        );
        const open = await tx.first<{ n: number }>(
          "SELECT count(*) AS n FROM command WHERE user_id = ? AND order_id = ? AND state IN ('pending', 'failed')",
          [userId, orderId],
        );
        if (!visit?.submitted_at || (open?.n ?? 0) > 0) return [];
        return removeVisit(tx, orderId);
      });
    },
  };
}
