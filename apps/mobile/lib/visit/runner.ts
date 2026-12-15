import { ApiError } from "../api/client";
import { LocalFileError } from "./executor";
import type { Command, CommandError, VisitStore } from "./store";

export type RunOutcome = {
  /** Why the run stopped early: no connection (or server trouble), or a refused session. */
  stopped: null | "connection" | "unauthorized";
  /** Orders whose submit the server accepted in this run. */
  submitted: string[];
};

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
 * Sends the pending commands in the order they were made (field app PR 2: while the app is in
 * the foreground; PR 3 adds sending in the background and sync).
 *
 * - No connection, a timeout or server trouble: stop; the command stays pending.
 * - A refused session (401): stop.
 * - 403/404: the order was reassigned, cancelled or removed. Its queue stops and the visit is
 *   marked "unassigned"; its draft and commands are kept (never deleted automatically in PR 2;
 *   conflicts come with PR 3). Other orders go on.
 * - Any other refusal (400, 409, 422, a missing photo file): that command fails with the
 *   reason, shown to the technician; the queue goes on.
 */
export async function runQueue(
  store: VisitStore,
  execute: (command: Command) => Promise<void>,
): Promise<RunOutcome> {
  const blocked = await store.blockedOrders();
  const submitted: string[] = [];
  for (const command of await store.pendingCommands()) {
    if (blocked.has(command.orderId)) continue;
    try {
      await execute(command);
    } catch (error) {
      const reason = errorOf(error);
      if (error instanceof ApiError && error.retryable) {
        await store.markAttempt(command.id, reason);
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
