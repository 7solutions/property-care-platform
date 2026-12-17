import "server-only";
import { createHash } from "node:crypto";
import {
  answersBodySchema,
  canonicalJson,
  commandRoute,
  idempotencyKeySchema,
  meterReadingsBodySchema,
  photoConfirmBodySchema,
  startBodySchema,
  submitBodySchema,
  urgentCallBodySchema,
  type SyncBatch,
  type SyncCommandType,
} from "@pcp/shared";
import { callerFrom, handle, orderId, parseBody, photoIdOf, readJson } from "./api";
import { ReportError, fromDbError } from "./errors";
import {
  confirmPhoto,
  recordUrgentCall,
  removePhoto,
  saveAnswers,
  saveReadings,
  startReport,
  submitReport,
  type ReportCaller,
} from "./service";

// The writes of a visit report (field app PR 3a, decided 2026-12-15): one executor for the
// single endpoints (/api/v1/work-orders/{id}/…) and the sync batch (POST /api/v1/sync). A
// command names its single endpoint (commandRoute in @pcp/shared) and runs the same service
// function with the same body check, so both ways write the same rows and give the same answer.
//
// Idempotency-Key (rule 8): with a key, the successful answer is stored per user and key for 30
// days (public.save_idempotent_response, migration 0031) together with the request (method,
// path, SHA-256 of the canonical body). The same request again gets the stored answer without
// running; the same key with another request is refused (422, idempotency_key_reused).
// Refusals are not stored: they depend on the order's state at that moment (an order given back
// to the technician must accept the same command again).

export type Command = {
  type: SyncCommandType;
  workOrderId: string;
  photoId?: string;
  /** The endpoint's body as JSON; undefined counts as {}. */
  body: unknown;
};

const run: Record<SyncCommandType, (caller: ReportCaller, command: Command) => Promise<unknown>> = {
  start: (caller, c) => startReport(caller, c.workOrderId, parseBody(c.body, startBodySchema)),
  answers: (caller, c) => saveAnswers(caller, c.workOrderId, parseBody(c.body, answersBodySchema)),
  meterReadings: (caller, c) =>
    saveReadings(caller, c.workOrderId, parseBody(c.body, meterReadingsBodySchema)),
  photo: (caller, c) =>
    confirmPhoto(caller, c.workOrderId, parseBody(c.body, photoConfirmBodySchema)),
  removePhoto: (caller, c) => removePhoto(caller, c.workOrderId, c.photoId!),
  submit: async (caller, c) =>
    submitReport(caller, c.workOrderId, parseBody(c.body, submitBodySchema).timeSpentMinutes),
  urgentCall: (caller, c) =>
    recordUrgentCall(caller, c.workOrderId, parseBody(c.body, urgentCallBodySchema)),
};

type Stored = {
  method: string;
  path: string;
  body_hash: string;
  status: number;
  response: unknown;
};

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Runs one write, with the key store when a key is given. The answer of a success. */
export async function executeCommand(
  caller: ReportCaller,
  command: Command,
  key: string | null,
): Promise<unknown> {
  const checked: Command = {
    ...command,
    workOrderId: orderId(command.workOrderId),
    ...(command.type === "removePhoto" ? { photoId: photoIdOf(command.photoId ?? "") } : {}),
  };
  if (key === null) return run[checked.type](caller, checked);
  const { method, path } = commandRoute(checked);
  return withIdempotencyKey(
    caller,
    key,
    { method, path, bodyHash: sha256(canonicalJson(checked.body)) },
    () => run[checked.type](caller, checked),
  );
}

/**
 * Any write with an Idempotency-Key (rule 8): the stored answer of the same request, 422 for the
 * same key with another request, else the write and its answer stored. Also used by the own
 * profile and password endpoints (lib/field/profile.ts).
 */
export async function withIdempotencyKey(
  caller: ReportCaller,
  key: string,
  request: { method: string; path: string; bodyHash: string },
  write: () => Promise<unknown>,
): Promise<unknown> {
  const { method, path, bodyHash } = request;
  const found = await caller.supabase.rpc("idempotent_response", { p_key: key });
  if (found.error) throw fromDbError("Idempotency lookup failed", found.error);
  const stored = ((found.data ?? []) as Stored[])[0];
  if (stored) {
    if (stored.method !== method || stored.path !== path || stored.body_hash !== bodyHash) {
      throw new ReportError(
        "idempotency_key_reused",
        "The Idempotency-Key was used for another request",
      );
    }
    return stored.response;
  }

  const result = await write();
  const saved = await caller.supabase.rpc("save_idempotent_response", {
    p_key: key,
    p_method: method,
    p_path: path,
    p_body_hash: bodyHash,
    p_status: 200,
    p_response: result,
  });
  if (saved.error) {
    // The write itself succeeded; a retry runs it again, which every write allows.
    console.error("Idempotency store failed", saved.error.code, saved.error.message);
    return result;
  }
  // A parallel retry with the same request may have stored its answer first: that one counts.
  const first = ((saved.data ?? []) as Stored[])[0];
  return first && first.body_hash === bodyHash ? first.response : result;
}

/** The Idempotency-Key header, if any; 400 when it is not a valid key. */
export function idempotencyKey(request: Request): string | null {
  const header = request.headers.get("idempotency-key");
  if (header === null) return null;
  const parsed = idempotencyKeySchema.safeParse(header);
  if (!parsed.success) throw new ReportError("invalid", "The Idempotency-Key is not valid");
  return parsed.data;
}

/** A single endpoint's write: the key from the header, the body from the request. */
export async function runSingle(
  caller: ReportCaller,
  request: Request,
  target: { type: SyncCommandType; workOrderId: string; photoId?: string },
): Promise<unknown> {
  const key = idempotencyKey(request);
  const body = target.type === "removePhoto" ? undefined : await readJson(request);
  return executeCommand(caller, { ...target, body }, key);
}

/** The route of a single write endpoint. */
export function commandEndpoint(
  request: Request,
  type: SyncCommandType,
  params: Promise<{ id: string; photoId?: string }>,
): Promise<Response> {
  return handle(
    request,
    async (caller) => {
      const { id, photoId } = await params;
      return runSingle(caller, request, { type, workOrderId: id, photoId });
    },
    callerFrom,
  );
}

export type SyncResult = { id: string; status: number; body: unknown };

/**
 * POST /api/v1/sync: the commands in order, each answered as its single endpoint would answer
 * (status and body). After a refused command the later commands of the same order are skipped
 * (424, earlier_command_failed): they may depend on it. After a server failure every later
 * command is skipped. The app sends the skipped ones again.
 */
export async function runBatch(
  caller: ReportCaller,
  batch: SyncBatch,
): Promise<{ results: SyncResult[] }> {
  const results: SyncResult[] = [];
  const refusedOrders = new Map<string, string>();
  let failed: string | null = null;
  for (const command of batch.commands) {
    const blockedBy = failed ?? refusedOrders.get(command.workOrderId) ?? null;
    if (blockedBy !== null) {
      const skipped = new ReportError(
        "skipped",
        failed === null
          ? "An earlier command of this work order was not accepted"
          : "An earlier command failed",
        { commandId: blockedBy },
      );
      results.push({ id: command.id, status: skipped.status, body: skipped.toJSON() });
      continue;
    }
    try {
      const body = await executeCommand(
        caller,
        {
          type: command.type,
          workOrderId: command.workOrderId,
          photoId: "photoId" in command ? command.photoId : undefined,
          body: command.body,
        },
        command.id,
      );
      // The same JSON a single endpoint sends.
      results.push({ id: command.id, status: 200, body: JSON.parse(JSON.stringify(body)) });
    } catch (error) {
      const refusal =
        error instanceof ReportError
          ? error
          : (console.error("Sync command failed", error),
            new ReportError("unavailable", "The service is unavailable"));
      results.push({ id: command.id, status: refusal.status, body: refusal.toJSON() });
      if (refusal.code === "unavailable") failed = command.id;
      else refusedOrders.set(command.workOrderId, command.id);
    }
  }
  return { results };
}
