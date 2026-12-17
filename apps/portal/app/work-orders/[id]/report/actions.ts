"use server";

import { revalidatePath } from "next/cache";
import {
  answersBodySchema,
  fieldErrors,
  meterReadingsBodySchema,
  noteBodySchema,
  photoConfirmBodySchema,
  publishBodySchema,
  reopenBodySchema,
  startBodySchema,
  submitBodySchema,
  uploadBodySchema,
  type Action,
  type FieldErrorKey,
} from "@pcp/shared";
import { z } from "zod";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import { ReportError, type ReportErrorCode } from "@/lib/reports/errors";
import {
  confirmPhoto,
  publishReport,
  reopenReport,
  requestUpload,
  saveAnswers,
  saveOwnerNote,
  saveReadings,
  startReport,
  submitReport,
  type ReportCaller,
  type UploadTicket,
} from "@/lib/reports/service";
import { createClient } from "@/lib/supabase/server";

// The portal's report entry (pilot: the office enters reports before the field app exists) and
// review. Every action calls the same service as the REST API (lib/reports/service.ts) with
// the user's own session, so RLS and the report functions of migration 0016 decide.

export type ReportErrorKey =
  | "notAllowed"
  | "notFound"
  | "conflict"
  | "incomplete"
  | "invalid"
  | "uploadFailed"
  | "unavailable";

export type ReportActionState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | {
      status: "error";
      error: ReportErrorKey;
      fields?: Record<string, FieldErrorKey>;
      missing?: { answers: number; photos: number; meterPhotos: number };
    };

const errorKeys: Record<ReportErrorCode, ReportErrorKey> = {
  unauthorized: "notAllowed",
  forbidden: "notAllowed",
  not_found: "notFound",
  conflict: "conflict",
  incomplete: "incomplete",
  invalid: "invalid",
  upload_failed: "uploadFailed",
  // Only the API (key store, sync batch, password change) gives these; the actions never do.
  idempotency_key_reused: "conflict",
  skipped: "unavailable",
  rate_limited: "unavailable",
  unavailable: "unavailable",
};

const uuid = z.uuid();

/** The caller for an action: the session must allow it; the client is the user's own. */
async function callerFor(action: Action): Promise<ReportCaller | null> {
  const session = await getSession();
  if (!canAct(session, action)) return null;
  return { supabase: await createClient(), session };
}

function failed(error: unknown): ReportActionState {
  if (!(error instanceof ReportError)) {
    console.error("Report action failed", error);
    return { status: "error", error: "unavailable" };
  }
  const state: ReportActionState = { status: "error", error: errorKeys[error.code] };
  if (error.code === "incomplete") {
    const details = (error.details ?? {}) as {
      missingAnswers?: unknown[];
      missingPhotos?: unknown[];
      missingMeterPhotos?: unknown[];
    };
    state.missing = {
      answers: details.missingAnswers?.length ?? 0,
      photos: details.missingPhotos?.length ?? 0,
      meterPhotos: details.missingMeterPhotos?.length ?? 0,
    };
  }
  return state;
}

function revalidateReport(id: string) {
  revalidatePath(`/work-orders/${id}/report`);
  revalidatePath(`/work-orders/${id}`);
  revalidatePath("/work-orders");
  revalidatePath("/schedule");
}

/** Runs one report step for an order id; the step returns the report, which is not needed here. */
async function step(
  action: Action,
  rawId: unknown,
  run: (caller: ReportCaller, id: string) => Promise<unknown>,
): Promise<ReportActionState> {
  const id = uuid.safeParse(rawId);
  const caller = await callerFor(action);
  if (!caller || !id.success) return { status: "error", error: "notAllowed" };
  try {
    await run(caller, id.data);
  } catch (error) {
    return failed(error);
  }
  revalidateReport(id.data);
  return { status: "done", at: Date.now() };
}

/** Form data parsed with an API body schema; field errors otherwise. */
function parse<T extends z.ZodType>(schema: T, values: unknown) {
  const parsed = schema.safeParse(values);
  return parsed.success
    ? ({ ok: true, data: parsed.data } as const)
    : ({
        ok: false,
        state: { status: "error", error: "invalid", fields: fieldErrors(parsed.error) },
      } as const);
}

export async function startReportAction(
  _previous: ReportActionState,
  formData: FormData,
): Promise<ReportActionState> {
  const values = formValues(formData);
  const body = parse(startBodySchema, { performedBy: values.performedBy });
  if (!body.ok) return body.state;
  return step("report.enter", values.id, (caller, id) => startReport(caller, id, body.data));
}

/** Answers from the entry form (sent as data, not as form fields). */
export async function saveAnswersAction(
  workOrderId: string,
  answers: unknown,
): Promise<ReportActionState> {
  const body = parse(answersBodySchema, { answers });
  if (!body.ok) return body.state;
  return step("report.enter", workOrderId, (caller, id) => saveAnswers(caller, id, body.data));
}

export async function saveReadingsAction(
  workOrderId: string,
  readings: unknown,
): Promise<ReportActionState> {
  const body = parse(meterReadingsBodySchema, { readings });
  if (!body.ok) return body.state;
  return step("report.enter", workOrderId, (caller, id) => saveReadings(caller, id, body.data));
}

export type UploadTicketState =
  { status: "ready"; ticket: UploadTicket } | { status: "error"; error: ReportErrorKey };

/** Step 1 of a photo: a signed upload URL for the client's photo id. */
export async function requestReportUpload(input: {
  workOrderId: string;
  photoId: string;
}): Promise<UploadTicketState> {
  const body = uploadBodySchema.safeParse(input);
  const caller = await callerFor("report.enter");
  if (!caller || !body.success) return { status: "error", error: "notAllowed" };
  try {
    return { status: "ready", ticket: await requestUpload(caller, body.data) };
  } catch (error) {
    const state = failed(error);
    return { status: "error", error: state.status === "error" ? state.error : "unavailable" };
  }
}

/** Step 2: the uploaded photo is checked and saved. */
export async function confirmReportPhoto(
  workOrderId: string,
  input: {
    photoId: string;
    roomId: string | null;
    answerId: string | null;
    takenAt: string | null;
  },
): Promise<ReportActionState> {
  const body = parse(photoConfirmBodySchema, input);
  if (!body.ok) return body.state;
  return step("report.enter", workOrderId, (caller, id) => confirmPhoto(caller, id, body.data));
}

export async function submitReportAction(
  _previous: ReportActionState,
  formData: FormData,
): Promise<ReportActionState> {
  const values = formValues(formData);
  const body = parse(submitBodySchema, values);
  if (!body.ok) return body.state;
  return step("report.enter", values.id, (caller, id) =>
    submitReport(caller, id, body.data.timeSpentMinutes),
  );
}

export async function saveNoteAction(
  _previous: ReportActionState,
  formData: FormData,
): Promise<ReportActionState> {
  const values = formValues(formData);
  const body = parse(noteBodySchema, values);
  if (!body.ok) return body.state;
  return step("report.publish", values.id, (caller, id) =>
    saveOwnerNote(caller, id, body.data.ownerNote),
  );
}

/** "Objavi izvještaj vlasniku", with the note as it stands in the form. */
export async function publishAction(
  _previous: ReportActionState,
  formData: FormData,
): Promise<ReportActionState> {
  const values = formValues(formData);
  const body = parse(publishBodySchema, values);
  if (!body.ok) return body.state;
  return step("report.publish", values.id, (caller, id) =>
    publishReport(caller, id, body.data.ownerNote),
  );
}

export async function reopenAction(
  _previous: ReportActionState,
  formData: FormData,
): Promise<ReportActionState> {
  const values = formValues(formData);
  const body = parse(reopenBodySchema, values);
  if (!body.ok) return body.state;
  return step("report.publish", values.id, (caller, id) =>
    reopenReport(caller, id, body.data.reason),
  );
}
