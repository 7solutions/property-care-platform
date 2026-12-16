import { ApiError } from "../api/client";
import { LocalFileError } from "./executor";
import type { Command, CommandError, VisitStore } from "./store";

export type RunOutcome = {
  /**
   * Why the run stopped early: no connection (or server trouble), a refused session, the next
   * command's waiting time after a failed try is not over (only when not forced), or the phone's
   * database failed (nothing is lost; the next sync tries again).
   */
  stopped: null | "connection" | "unauthorized" | "waiting" | "storage";
  /** Orders whose submit the server accepted in this run. */
  submitted: string[];
};

/** How long the timer waits after the n-th failed try: 30 s, doubling, at most 15 min. */
export function retryDelayMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 15 * 60_000);
}

const errorOf = (error: unknown): CommandError => {
  if (error instanceof ApiError) {
    return {
      kind: error.kind,
      status: error.status,
      code: error.code,
      reason: error.reason,
      message: error.message,
      details: error.details,
    };
  }
  if (error instanceof LocalFileError) {
    return {
      kind: "file",
      status: null,
      code: null,
      reason: null,
      message: error.message,
      details: null,
    };
  }
  return {
    kind: "invalidResponse",
    status: null,
    code: null,
    reason: null,
    message: error instanceof Error ? error.message : String(error),
    details: null,
  };
};

/**
 * Sends the pending commands in the order they were made, in the foreground and in the
 * background (the visit service decides when; lib/visit/service.ts).
 *
 * - No connection, a timeout or server trouble: stop; the command stays pending and waits
 *   longer after every failed try (retryDelayMs). Only the timer honours the wait (force:
 *   false); a change, the connection coming back, the app coming to the front or "try again"
 *   send at once.
 * - A refused session (401): stop.
 * - 403/404: the order was reassigned, cancelled or removed. Its queue stops and the visit is
 *   marked "unassigned"; its draft and commands are kept, never deleted automatically. The
 *   order sync unblocks it when it is assigned back, or marks it "cancelled" (only then may
 *   the technician discard it). Other orders go on.
 * - Any other refusal (400, 409, 422, a missing photo file): that command fails with the
 *   reason, shown to the technician; the queue goes on.
 */
export async function runQueue(
  store: VisitStore,
  execute: (command: Command) => Promise<void>,
  options: { force?: boolean } = {},
): Promise<RunOutcome> {
  const blocked = await store.blockedOrders();
  const submitted: string[] = [];
  let first = true;
  for (const command of await store.pendingCommands()) {
    if (blocked.has(command.orderId)) continue;
    if (first && options.force === false && (await store.waiting(command.id))) {
      return { stopped: "waiting", submitted };
    }
    first = false;
    try {
      await execute(command);
    } catch (error) {
      const reason = errorOf(error);
      if (error instanceof ApiError && error.retryable) {
        await store.markAttempt(command.id, reason, retryDelayMs);
        return { stopped: "connection", submitted };
      }
      if (error instanceof ApiError && error.kind === "unauthorized") {
        await store.markAttempt(command.id, reason);
        return { stopped: "unauthorized", submitted };
      }
      if (error instanceof ApiError && (error.kind === "forbidden" || error.kind === "notFound")) {
        await store.markAttempt(command.id, reason);
        await store.setBlocked(command.orderId, "unassigned");
        blocked.add(command.orderId);
        continue;
      }
      await store.markFailed(command.id, reason);
      continue;
    }
    await store.markDone(command.id);
    if (command.type === "submit") {
      await store.markSubmitted(command.orderId);
      submitted.push(command.orderId);
    }
  }
  return { stopped: null, submitted };
}
