import type { RejectionReason } from "@pcp/shared";

/**
 * Errors of the report API, one shape for every endpoint: { code, message, details, reason }.
 * The database's refusals map to HTTP statuses by their SQLSTATE (migration 0016). `reason` is a
 * code from @pcp/shared (rejectionReasons) the field app translates; the message stays English.
 */
export type ReportErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "incomplete"
  | "invalid"
  | "upload_failed"
  | "idempotency_key_reused"
  | "skipped"
  | "rate_limited"
  | "unavailable";

const statuses: Record<ReportErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  incomplete: 422,
  invalid: 400,
  upload_failed: 422,
  idempotency_key_reused: 422,
  /** A command of the sync batch that did not run because an earlier one was not accepted. */
  skipped: 424,
  /** Too many failed password changes (5 in 15 minutes, migration 0034). */
  rate_limited: 429,
  unavailable: 500,
};

/** The refusals the field app can meet, by their (database or API) message. */
const messageReasons: Record<string, RejectionReason> = {
  "Two-factor login is required": "two_factor_required",
  "Work order not found": "work_order_not_found",
  "Only a scheduled work order can be started": "not_scheduled",
  "The work order is not in progress": "not_in_progress",
  "The position is not valid": "position_invalid",
  "The item is not on this work order's checklist": "item_not_on_checklist",
  "This checklist item is answered per room": "item_per_room",
  "This checklist item is not answered per room": "item_not_per_room",
  "The room is not part of this property": "room_not_on_property",
  "Answer the item before adding its photo": "answer_first",
  "The answer belongs to another work order": "answer_other_order",
  "The meter is not active": "meter_inactive",
  "A reading id belongs to another reading": "reading_id_taken",
  "The photo id is taken": "photo_id_taken",
  "The photo was not uploaded": "photo_not_uploaded",
  "The photo is too large or not a JPEG": "photo_rejected",
  "Photo not found": "photo_not_found",
  "Only your own photos can be removed": "not_own_photo",
  "The time spent is not valid": "time_spent_invalid",
  "The report is incomplete": "incomplete",
  "The Idempotency-Key is not valid": "invalid_idempotency_key",
  // The own profile and password (technician profile, migration 0034).
  "The name is not valid": "name_invalid",
  "The phone number is not valid": "phone_invalid",
  "The language is not valid": "language_invalid",
  "The current password is wrong": "current_password_wrong",
  "The new password is too weak": "password_weak",
  "Too many attempts": "too_many_attempts",
};

/** Without a known message, the code alone says this much. */
const codeReasons: Partial<Record<ReportErrorCode, RejectionReason>> = {
  unauthorized: "not_signed_in",
  forbidden: "not_allowed",
  invalid: "invalid_body",
  incomplete: "incomplete",
  idempotency_key_reused: "idempotency_key_reused",
  skipped: "earlier_command_failed",
  rate_limited: "too_many_attempts",
  unavailable: "unavailable",
};

export class ReportError extends Error {
  readonly code: ReportErrorCode;
  readonly details: unknown;
  readonly reason: RejectionReason | null;

  constructor(code: ReportErrorCode, message: string, details: unknown = null) {
    super(message);
    this.code = code;
    this.details = details;
    this.reason = messageReasons[message] ?? codeReasons[code] ?? null;
  }

  get status(): number {
    return statuses[this.code];
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details, reason: this.reason };
  }
}

type DbError = { code?: string | null; message: string; details?: string | null };

function parseDetails(details: string | null | undefined): unknown {
  if (!details) return null;
  try {
    return JSON.parse(details);
  } catch {
    return details;
  }
}

/**
 * A PostgREST error as a ReportError:
 * P0002 not found (also everything the caller may not see) → 404; 42501 → 403;
 * 55000 wrong status → 409; "The report is incomplete" → 422 with what is missing;
 * other constraint and input errors → 400; anything else → 500 (logged).
 */
export function fromDbError(context: string, error: DbError): ReportError {
  const code = error.code ?? "";
  if (code === "P0002" || code === "PGRST116") {
    // A photo the order does not have (migration 0031); everything else is the order itself.
    if (error.message === "Photo not found") return new ReportError("not_found", error.message);
    return new ReportError("not_found", "Work order not found");
  }
  if (code === "42501") return new ReportError("forbidden", error.message);
  if (code === "55000") return new ReportError("conflict", error.message);
  if (code === "23514" && error.message.includes("The report is incomplete")) {
    return new ReportError("incomplete", error.message, parseDetails(error.details));
  }
  if (["23514", "23503", "23505", "23502", "22023", "22P02", "22003"].includes(code)) {
    return new ReportError("invalid", error.message);
  }
  console.error(context, code, error.message);
  return new ReportError("unavailable", "The service is unavailable");
}
