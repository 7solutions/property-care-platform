import { meterWarning, type MeterWarning } from "@pcp/shared";
import { ApiError } from "../api/client";
import type { SyncOrdersResult } from "../offline/sync";
import { runQueue, type RunOutcome } from "./runner";
import type {
  AnswerDraft,
  CameraTarget,
  Command,
  CommandError,
  PhotoPayload,
  ReadingDraft,
  Unsent,
  VisitDraft,
  VisitStore,
} from "./store";
import type { FieldReport } from "./report";

/**
 * What the visit screens call (field app PR 2). Every action is written to the phone first
 * (draft and command in one transaction), then the queue is sent. The screens never call the
 * network themselves. Field app PR 3b: every sync also brings the phone's copy of the orders
 * up to date (pullOrders, after the queue, so the server already has this phone's changes);
 * onOrders hears what the office changed, for the notification.
 */
export function createVisitService(ports: {
  store: VisitStore;
  execute: (command: Command) => Promise<void>;
  deleteFile: (uri: string) => Promise<void>;
  newId: () => string;
  now: () => Date;
  pullOrders?: () => Promise<SyncOrdersResult>;
  onOrders?: (result: SyncOrdersResult) => void | Promise<void>;
}) {
  const { store } = ports;
  const listeners = new Set<() => void>();
  let running: Promise<RunOutcome> | null = null;
  let again = false;
  let lastOutcome: RunOutcome = { stopped: null, submitted: [] };
  let force = true;
  let ordersError: ApiError | null = null;

  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // a screen's listener must not stop the others
      }
    }
  };

  async function deleteFiles(files: string[]) {
    for (const file of files) {
      try {
        await ports.deleteFile(file);
      } catch {
        // an undeletable file only costs space
      }
    }
  }

  async function runOnce(): Promise<RunOutcome> {
    const forced = force;
    force = false;
    const outcome = await runQueue(store, ports.execute, { force: forced });
    for (const orderId of outcome.submitted) await deleteFiles(await store.finish(orderId));
    return outcome;
  }

  /** The orders' copy; an order assigned back has its queue sent at once. */
  async function pull(outcome: RunOutcome): Promise<RunOutcome> {
    if (!ports.pullOrders || outcome.stopped === "unauthorized") return outcome;
    let result: SyncOrdersResult;
    try {
      result = await ports.pullOrders();
      ordersError = null;
    } catch (error) {
      ordersError =
        error instanceof ApiError
          ? error
          : new ApiError("invalidResponse", null, error instanceof Error ? error.message : "Error");
      return ordersError.kind === "unauthorized"
        ? { ...outcome, stopped: "unauthorized" }
        : outcome;
    }
    try {
      await ports.onOrders?.(result);
    } catch {
      // a notification that cannot be shown must not stop the sync
    }
    if (result.reassigned.length === 0) return outcome;
    force = true;
    const again = await runOnce();
    return { ...again, submitted: [...outcome.submitted, ...again.submitted] };
  }

  /**
   * Sends the queue, then brings the orders up to date; one run at a time (a call during a run
   * makes it run once more). Only the retry timer passes force: false, so a command that has
   * just failed a try waits (runner.ts, retryDelayMs); every other caller sends at once.
   */
  function sync(options: { force?: boolean } = {}): Promise<RunOutcome> {
    if (options.force !== false) force = true;
    if (running) {
      again = true;
      return running;
    }
    running = (async (): Promise<RunOutcome> => {
      let outcome: RunOutcome;
      // A change saved while the orders are pulled sets `again` too: it is sent before the
      // run ends, not left for the next trigger.
      do {
        do {
          again = false;
          outcome = await runOnce();
        } while (again && outcome.stopped === null);
        outcome = await pull(outcome);
      } while (again && outcome.stopped === null);
      lastOutcome = outcome;
      return outcome;
    })()
      // Never rejects: callers fire it and forget (a change, the timer, the network listener).
      // A failure of the phone's database stops this run; commands stay as they are.
      .catch((error: unknown): RunOutcome => {
        console.warn("[sync] stopped:", error instanceof Error ? error.message : error);
        again = false;
        force = true;
        lastOutcome = { stopped: "storage", submitted: [] };
        return lastOutcome;
      })
      .finally(() => {
        running = null;
        notify();
      });
    return running;
  }

  /** A change was saved: tell the screens, then send it. */
  async function changed() {
    notify();
    void sync();
  }

  return {
    sync,

    /** Resolves when no sync is running (tests, and the finish screen's "sending…"). */
    async idle(): Promise<void> {
      while (running) await running;
    },

    lastOutcome: () => lastOutcome,

    /** Why the orders could not be brought up to date in the last sync (null: they were). */
    ordersError: () => ordersError,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    get: (orderId: string): Promise<VisitDraft | null> => store.getVisit(orderId),

    unsent: (orderId?: string): Promise<Unsent> => store.unsent(orderId),

    commands: (orderId: string): Promise<Command[]> => store.commandsOf(orderId),

    /** The reason the last submit of the order was refused, if it was. */
    async lastSubmitError(orderId: string): Promise<CommandError | null> {
      const submits = (await store.commandsOf(orderId)).filter((c) => c.type === "submit");
      const last = submits.at(-1);
      return last?.state === "failed" ? last.error : null;
    },

    async start(
      orderId: string,
      position: { latitude: number; longitude: number } | null,
    ): Promise<void> {
      await store.start(orderId, ports.newId(), {
        startedAt: ports.now().toISOString(),
        latitude: position?.latitude ?? null,
        longitude: position?.longitude ?? null,
      });
      await changed();
    },

    /** The server's state of a visit in progress becomes the draft (nothing to send). */
    async adopt(orderId: string, report: FieldReport): Promise<void> {
      const answerKey = new Map(report.answers.map((a) => [a.id, a]));
      await store.adopt(orderId, {
        startedAt: report.workOrder.startedAt,
        answers: report.answers.map(({ id: _id, ...answer }) => answer),
        readings: report.readings,
        photos: report.photos.map((photo) => {
          const answer = photo.answerId ? answerKey.get(photo.answerId) : undefined;
          return {
            id: photo.id,
            itemId: answer?.itemId ?? null,
            roomId: answer?.roomId ?? photo.roomId,
            meterId: report.readings.find((r) => r.photoId === photo.id)?.meterId ?? null,
            takenAt: photo.takenAt ?? photo.createdAt,
            latitude: null,
            longitude: null,
            createdAt: photo.createdAt,
          };
        }),
      });
      notify();
    },

    async answer(orderId: string, answer: AnswerDraft): Promise<void> {
      await store.saveAnswer(orderId, ports.newId(), answer);
      await changed();
    },

    /** "Pozovi kancelariju" after an urgent finding: recorded on the finding's alert (FA-32). */
    async urgentCall(orderId: string, itemId: string, roomId: string | null): Promise<void> {
      await store.recordUrgentCall(orderId, ports.newId(), {
        itemId,
        roomId,
        calledAt: ports.now().toISOString(),
      });
      await changed();
    },

    async addPhoto(orderId: string, photo: PhotoPayload): Promise<void> {
      await store.addPhoto(orderId, ports.newId(), photo);
      await changed();
    },

    /**
     * Saves the meter's reading (one per visit) and returns the warning to show at once, from
     * the meter's earlier readings and the same rule as the database.
     */
    async saveReading(
      orderId: string,
      meter: { id: string; history: { value: number; readAt: string }[] },
      value: number,
      photoId: string | null,
    ): Promise<MeterWarning | null> {
      const readAt = ports.now().toISOString();
      const warning = meterWarning(value, readAt, meter.history);
      const existing = (await store.getVisit(orderId))?.readings.find(
        (r) => r.meterId === meter.id,
      );
      const reading: ReadingDraft = {
        id: existing?.id ?? ports.newId(),
        meterId: meter.id,
        value,
        photoId,
        readAt,
        warning,
      };
      await store.saveReading(orderId, ports.newId(), reading);
      await changed();
      return warning;
    },

    saveOrderSnapshot: (orderId: string, order: unknown) => store.saveOrderSnapshot(orderId, order),
    orderSnapshot: (orderId: string) => store.orderSnapshot(orderId),
    setCameraTarget: (target: CameraTarget) => store.setCameraTarget(target),
    cameraTarget: () => store.cameraTarget(),
    clearCameraTarget: () => store.clearCameraTarget(),

    async setTimeSpent(orderId: string, minutes: number): Promise<void> {
      await store.setTimeSpent(orderId, minutes);
      notify();
    },

    /** Removes one of the technician's photos before submit (decided 2026-12-14, docs/open-questions.md). */
    async removePhoto(orderId: string, photoId: string): Promise<void> {
      await store.removePhoto(orderId, ports.newId(), photoId);
      await changed();
    },

    /**
     * "Odbaci lokalne podatke": only for an order the server reported cancelled; false when
     * refused. The photo files go with the draft.
     */
    async discard(orderId: string): Promise<boolean> {
      const files = await store.discard(orderId);
      if (!files) return false;
      await deleteFiles(files);
      notify();
      return true;
    },

    async submit(orderId: string, timeSpentMinutes: number): Promise<void> {
      await store.submit(orderId, ports.newId(), timeSpentMinutes);
      await changed();
    },

    /** "Try again": unblocks and re-queues failed commands, then sends. */
    async retry(orderId?: string): Promise<RunOutcome> {
      await store.retry(orderId);
      notify();
      return sync();
    },
  };
}

export type VisitService = ReturnType<typeof createVisitService>;
