import { localToUtc, utcToLocal } from "./date-input";
import { PROPERTY_TIME_ZONE } from "./time";

// Scheduled jobs (decided 2026-12-17, migration 0033): pg_cron runs them inside the database;
// every run is recorded in job_run, one row per tenant. Admins see them under "Zakazani poslovi".

export const jobNames = [
  "monthly_visits",
  "storage_cleanup",
  "idempotency_expiry",
  "quote_reminders",
  "contract_end",
] as const;
export type JobName = (typeof jobNames)[number];

export const jobStatuses = ["running", "succeeded", "failed", "skipped"] as const;
export type JobStatus = (typeof jobStatuses)[number];

/** The day of the month the next month's visits are generated (and every day after it). */
export const monthlyVisitsDay = 20;

/** A cancelled visit's reason when its contract ended before it (shown from the locales). */
export const contractEndedCancelReason = "contract_ended";

const hour = 60 * 60 * 1000;

/**
 * How long after its last success a job counts as late. The daily jobs run once a day (with
 * two hours of slack), the quote reminders every 15 minutes. The monthly visits are checked
 * against the 20th instead (monthlyVisitsDue).
 */
export const jobMaxAgeMs: Record<Exclude<JobName, "monthly_visits">, number> = {
  storage_cleanup: 26 * hour,
  idempotency_expiry: 26 * hour,
  contract_end: 26 * hour,
  quote_reminders: hour,
};

/**
 * The instant by which the monthly visits must have run at least once: the last 20th (local
 * time) that is at least four hours past, at its local midnight. The job runs at about 02:00
 * local on the 20th and every day after it, until the month ends.
 */
export function monthlyVisitsDue(now: Date, timeZone: string = PROPERTY_TIME_ZONE): Date {
  const { date } = utcToLocal(now.toISOString(), timeZone);
  let [year, month] = date.split("-").map(Number) as [number, number];
  const twentieth = (y: number, m: number) =>
    new Date(
      localToUtc(`${y}-${String(m).padStart(2, "0")}-${monthlyVisitsDay}`, "00:00", timeZone),
    );
  let due = twentieth(year, month);
  if (now.getTime() < due.getTime() + 4 * hour) {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    due = twentieth(year, month);
  }
  return due;
}

export type JobRunSummary = {
  status: JobStatus;
  startedAt: string;
  finishedAt: string | null;
};

export type JobHealth = "ok" | "late" | "failed" | "never";

/**
 * A job's health for one tenant from its runs (any order): "never" without any run, "failed"
 * when its latest finished run (skipped ones aside) failed, "late" when its last success is
 * older than it should be, and "ok" otherwise. A run still going counts as neither.
 */
export function jobHealth(job: JobName, runs: JobRunSummary[], now: Date = new Date()): JobHealth {
  if (runs.length === 0) return "never";
  const byStart = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const latest = byStart.find((run) => run.status === "succeeded" || run.status === "failed");
  if (latest?.status === "failed") return "failed";
  const success = byStart.find((run) => run.status === "succeeded");
  if (!success) return "late";
  const at = new Date(success.finishedAt ?? success.startedAt).getTime();
  if (job === "monthly_visits") {
    return at >= monthlyVisitsDue(now).getTime() ? "ok" : "late";
  }
  return now.getTime() - at <= jobMaxAgeMs[job] ? "ok" : "late";
}
