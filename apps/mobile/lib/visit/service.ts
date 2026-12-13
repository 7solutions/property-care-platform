import { meterWarning, type MeterWarning } from "@pcp/shared";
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
 * (draft and command in one transaction), then the queue is sent while the app is in the
 * foreground. The screens never call the network themselves.
 */
export function createVisitService(ports: {
  store: VisitStore;
  execute: (command: Command) => Promise<void>;
  deleteFile: (uri: string) => Promise<void>;
  newId: () => string;
  now: () => Date;
}) {
  const { store } = ports;
  const listeners = new Set<() => void>();
  let running: Promise<RunOutcome> | null = null;
  let again = false;
  let lastOutcome: RunOutcome = { stopped: null, submitted: [] };

  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // a screen's listener must not stop the others
      }
    }
  };

  async function runOnce(): Promise<RunOutcome> {
    const outcome = await runQueue(store, ports.execute);
    for (const orderId of outcome.submitted) {
      for (const file of await store.finish(orderId)) {
        try {
          await ports.deleteFile(file);
        } catch {
          // an undeletable file only costs space
        }
      }
    }
    return outcome;
  }

  /** Sends the queue; one run at a time (a call during a run makes it run once more). */
  function sync(): Promise<RunOutcome> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let outcome: RunOutcome;
      do {
        again = false;
        outcome = await runOnce();
      } while (again && outcome.stopped === null);
      lastOutcome = outcome;
      return outcome;
    })().finally(() => {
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
