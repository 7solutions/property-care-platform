import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { baseColumns } from "./columns";
import { jobNameEnum, jobStatusEnum } from "./enums";
import { currentTenant, isAdmin } from "./policies";
import { tenant } from "./tenancy";

// Scheduled jobs (decided 2026-12-17, migration 0033).

/**
 * One run of a scheduled job for one tenant: when, how it ended, what it did (counts) and the
 * error, if any (a short message, no data). pg_cron starts the jobs inside the database; the
 * Storage cleanup runs in a Supabase Edge Function. An overlapping run is recorded as skipped.
 * Written only by the job functions of migration 0033; admins of the tenant read it. Runs
 * older than 90 days are removed by the Idempotency-Key expiry job.
 */
export const jobRun = pgTable(
  "job_run",
  {
    ...baseColumns,
    job: jobNameEnum("job").notNull(),
    /** What the run was for, when not simply "now": the month of generated visits (2027-01). */
    period: text("period"),
    status: jobStatusEnum("status").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
    counts: jsonb("counts").notNull().default({}),
    error: text("error"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenant.id] }),
    index("job_run_tenant_job_started_idx").on(t.tenantId, t.job, t.startedAt),
    // At most one run of a job per tenant at a time (the Storage cleanup spans several calls).
    uniqueIndex("job_run_one_running")
      .on(t.tenantId, t.job)
      .where(sql`${t.status} = 'running'`),
    check("job_run_finished", sql`(${t.status} = 'running') = (${t.finishedAt} is null)`),
    check("job_run_error_length", sql`length(${t.error}) <= 1000`),
    check("job_run_period_length", sql`length(${t.period}) <= 20`),
    check("job_run_counts_object", sql`jsonb_typeof(${t.counts}) = 'object'`),
    pgPolicy("job_run_select", {
      for: "select",
      to: authenticatedRole,
      using: sql`tenant_id = ${currentTenant} and ${isAdmin}`,
    }),
  ],
);
