/**
 * Errors of the report API, one shape for every endpoint: { code, message, details }. The
 * database's refusals map to HTTP statuses by their SQLSTATE (migration 0016).
 */
export type ReportErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "incomplete"
  | "invalid"
  | "upload_failed"
  | "unavailable";

const statuses: Record<ReportErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  incomplete: 422,
  invalid: 400,
  upload_failed: 422,
  unavailable: 500,
};

export class ReportError extends Error {
  readonly code: ReportErrorCode;
  readonly details: unknown;

  constructor(code: ReportErrorCode, message: string, details: unknown = null) {
    super(message);
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return statuses[this.code];
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details };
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
  if (code === "P0002" || code === "PGRST116")
    return new ReportError("not_found", "Work order not found");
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
