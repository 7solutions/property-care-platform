import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  jobHealth,
  jobNames,
  type JobHealth,
  type JobName,
  type JobRunSummary,
  type JobStatus,
  type WorkOrderStatus,
} from "@pcp/shared";

// Scheduled jobs (decided 2026-12-17, migration 0033): pg_cron runs them in the database and
// records every run in job_run, one row per tenant. Admins see the runs ("Zakazani poslovi") and,
// on the dashboard, the jobs that are late or failed. The office sees the visits planned after
// their contract's end. Reads only, under the caller's RLS.

export type JobRun = JobRunSummary & {
  job: JobName;
  period: string | null;
  counts: Record<string, unknown>;
  error: string | null;
};

export type JobOverview = {
  job: JobName;
  health: JobHealth;
  latest: JobRun | null;
  lastSuccessAt: string | null;
  recent: JobRun[];
};

/** Runs shown per job on the page. */
export const recentRunsPerJob = 30;

type RunRow = {
  job: JobName;
  status: JobStatus;
  period: string | null;
  started_at: string;
  finished_at: string | null;
  counts: Record<string, unknown> | null;
  error: string | null;
};

/** Every job with its health and its latest runs, in the order of jobNames. */
export function summarizeJobs(rows: RunRow[], now: Date = new Date()): JobOverview[] {
  const runs: JobRun[] = rows.map((row) => ({
    job: row.job,
    status: row.status,
    period: row.period,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    counts: row.counts ?? {},
    error: row.error,
  }));
  return jobNames.map((job) => {
    const own = runs
      .filter((run) => run.job === job)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const success = own.find((run) => run.status === "succeeded");
    return {
      job,
      health: jobHealth(job, own, now),
      latest: own[0] ?? null,
      lastSuccessAt: success ? (success.finishedAt ?? success.startedAt) : null,
      recent: own.slice(0, recentRunsPerJob),
    };
  });
}

/** The jobs an admin should look at: late or failed ("never" shows only on the page). */
export function jobsNeedingAttention(overview: JobOverview[]): JobOverview[] {
  return overview.filter((job) => job.health === "late" || job.health === "failed");
}

/**
 * The tenant's job runs of the last 35 days (enough for the monthly job's last 20th and 30 runs
 * of each daily job; the quarter-hourly quote reminders are limited by the row cap). RLS: admins.
 */
export async function loadJobOverview(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<JobOverview[]> {
  const since = new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("job_run")
    .select("job, status, period, started_at, finished_at, counts, error")
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(2000);
  if (error) {
    console.error("Job runs failed", error.message);
    throw new Error("unavailable");
  }
  return summarizeJobs((data ?? []) as RunRow[], now);
}

export type VisitAfterContractEnd = {
  workOrderId: string;
  propertyName: string;
  contractEnd: string;
  status: WorkOrderStatus;
  windowFrom: string | null;
  visitMonth: string | null;
  assigned: boolean;
};

/** Visits planned after their contract's end (assigned, scheduled or in progress). Office staff. */
export async function listVisitsAfterContractEnd(
  supabase: SupabaseClient,
): Promise<VisitAfterContractEnd[]> {
  const { data, error } = await supabase.rpc("visits_after_contract_end");
  if (error) {
    console.error("Visits after contract end failed", error.message);
    throw new Error("unavailable");
  }
  return (
    (data ?? []) as {
      work_order_id: string;
      property_name: string;
      contract_end: string;
      status: WorkOrderStatus;
      technician_id: string | null;
      window_from: string | null;
      visit_month: string | null;
    }[]
  ).map((row) => ({
    workOrderId: row.work_order_id,
    propertyName: row.property_name,
    contractEnd: row.contract_end,
    status: row.status,
    windowFrom: row.window_from,
    visitMonth: row.visit_month,
    assigned: row.technician_id !== null,
  }));
}
