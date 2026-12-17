/**
 * Runs one scheduled job now on the development project (decided 2026-12-17, migration 0033):
 *
 *   pnpm jobs:run contract_end
 *   pnpm jobs:run monthly_visits --at 2027-01-20T02:00:00Z
 *   pnpm jobs:run storage_cleanup
 *
 * The jobs run inside the database as pg_cron runs them (app.run_job); --at acts as if it were
 * that time (monthly visits, quote reminders, key expiry). storage_cleanup asks the Edge Function
 * through pg_net and waits for its runs. Prints the runs it made. Refuses unless APP_ENV is
 * development and the database is marked as development (pnpm jobs:setup).
 */
import { jobNames, type JobName } from "@pcp/shared";
import { connectDevelopment, requireDevelopmentDatabase } from "./jobs-env";

function parseArgs(argv: string[]): { job: JobName; at: string | null } {
  const [job, flag, at] = argv;
  if (!job || !(jobNames as readonly string[]).includes(job)) {
    throw new Error(`Usage: pnpm jobs:run <${jobNames.join("|")}> [--at <ISO time>]`);
  }
  if (flag !== undefined && (flag !== "--at" || !at || Number.isNaN(Date.parse(at)))) {
    throw new Error("--at needs an ISO time, e.g. 2027-01-20T02:00:00Z");
  }
  return { job: job as JobName, at: at ?? null };
}

async function main() {
  const { job, at } = parseArgs(process.argv.slice(2).filter((arg) => arg !== "--"));
  const sql = connectDevelopment(`run the ${job} job`);
  try {
    await requireDevelopmentDatabase(sql, `run the ${job} job`);
    const started = (await sql<{ started: Date }[]>`select clock_timestamp() as started`)[0]!
      .started;
    if (job === "storage_cleanup") {
      if (at) throw new Error("--at does not apply to the storage cleanup.");
      await sql`select app.request_storage_cleanup()`;
      // pg_net sends after the transaction; the function records its runs when it is done.
      for (let i = 0; i < 60; i++) {
        const [counts] = await sql<{ open: number; done: number }[]>`
          select count(*) filter (where status = 'running')::int as open,
                 count(*) filter (where status <> 'running')::int as done
            from job_run where job = 'storage_cleanup' and started_at >= ${started}`;
        const { open, done } = counts!;
        if (done > 0 && open === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    } else {
      await sql`select app.run_job(${job}::public.job_name, coalesce(${at}::timestamptz, now()))`;
    }
    const runs = await sql<
      {
        tenant: string;
        status: string;
        period: string | null;
        counts: unknown;
        error: string | null;
      }[]
    >`
      select t.name as tenant, r.status::text as status, r.period, r.counts, r.error
        from job_run r join tenant t on t.id = r.tenant_id
       where r.job = ${job}::public.job_name and r.started_at >= ${started}
       order by r.started_at, t.name`;
    if (runs.length === 0)
      console.log("No run recorded yet (the Edge Function may still be working).");
    for (const run of runs) {
      console.log(
        `${run.tenant}: ${run.status}${run.period ? ` (${run.period})` : ""} ${JSON.stringify(run.counts)}${run.error ? ` error: ${run.error}` : ""}`,
      );
    }
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
