/**
 * End-to-end check of the scheduled jobs on the development project (decided 2026-12-17,
 * migration 0033):
 *
 *   pnpm e2e:jobs                 (everything; needs pnpm jobs:setup, i.e. the deployed function)
 *   pnpm e2e:jobs --no-storage    (the database jobs only)
 *
 * Works in a tenant of its own ("E2E jobs <tag>"), so that acting at another time (p_now) never
 * touches the development tenants' data: every database job runs for that tenant only, twice,
 * and the runs, counts, audit entries and row-level security are checked. Two connections check
 * that an overlapping run is skipped. pg_cron's own runs are reported from cron.job_run_details.
 *
 * The Storage cleanup goes through the real path: app.request_storage_cleanup() → pg_net → the
 * Edge Function with the secret from Vault → the Storage API. It runs for every tenant, as it
 * does every night. A second call straight to the function asks for a short age of unconfirmed
 * uploads (60 seconds, accepted only by a database marked development): that removes every
 * upload without a row older than a minute in the development project, not only this run's.
 *
 * Cleanup deletes the tenant's rows, Storage objects and users and soft-deletes the tenant
 * (audit rows stay: append-only). Prints no keys or secrets. Refuses unless APP_ENV is
 * development and the database is marked development.
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { connectDevelopment, requireDevelopmentDatabase, required, type Sql } from "./jobs-env";

const withStorage = !process.argv.includes("--no-storage");
const sql = connectDevelopment("run the scheduled jobs end-to-end check");
const admin = createClient(
  required("NEXT_PUBLIC_SUPABASE_URL"),
  required("SUPABASE_SERVICE_ROLE_KEY"),
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const tag = randomBytes(4).toString("hex");
const bucket = "property-photos";

let failures = 0;
function check(label: string, ok: unknown, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}
/** Deep equality that ignores the order of object keys (jsonb sorts them its own way). */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, sorted(v)]),
    );
  }
  return value;
}
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

type Run = {
  status: string;
  period: string | null;
  counts: Record<string, unknown>;
  error: string | null;
};

/** The test tenant's runs of one job since a moment, oldest first. */
async function runsOf(tenant: string, job: string, since: Date): Promise<Run[]> {
  return sql<Run[]>`
    select status::text as status, period, counts, error from job_run
     where tenant_id = ${tenant} and job = ${job}::public.job_name and started_at >= ${since}
     order by started_at`;
}

async function runJob(job: string, tenant: string, at: string | null = null) {
  await sql`select app.run_job(${job}::public.job_name, coalesce(${at}::timestamptz, now()), ${tenant}::uuid)`;
}

async function now(): Promise<Date> {
  return (await sql<{ t: Date }[]>`select clock_timestamp() as t`)[0]!.t;
}

/** Runs fn as a signed-in user (role authenticated with these claims), like PostgREST. */
async function asUser<T>(claims: Record<string, unknown>, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ role: "authenticated", aal: "aal2", ...claims })}, true)`;
    await tx`set local role authenticated`;
    return fn(tx as unknown as Sql);
  })) as T;
}

/** Inserts with triggers and foreign-key checks off: history the rules would refuse today. */
async function raw(fn: (tx: Sql) => Promise<unknown>) {
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await fn(tx as unknown as Sql);
  });
}

const users: string[] = [];
let tenant: string | null = null;
const objects: string[] = [];

async function person(tenantId: string, role: "admin" | "dispatcher" | "technician") {
  const email = `jobs-e2e-${role}-${tag}@example.com`;
  const created = await admin.auth.admin.createUser({
    email,
    password: randomBytes(18).toString("base64url"),
    email_confirm: true,
  });
  if (created.error) throw new Error(`create user: ${created.error.message}`);
  const id = created.data.user.id;
  users.push(id);
  await sql`insert into profiles (id, tenant_id, full_name, email, role)
            values (${id}, ${tenantId}, ${`E2E ${role} ${tag}`}, ${email}, ${role})`;
  return { id, claims: { sub: id, tenant_id: tenantId, staff_role: role } };
}

async function main() {
  await requireDevelopmentDatabase(sql, "run the scheduled jobs end-to-end check");
  const [cron] = await sql<{ n: number }[]>`
    select count(*)::int as n from cron.job
     where jobname like 'pcp-%' and jobname not like 'pcp-push-%' and active`;
  check("pg_cron has the 5 jobs, active", cron!.n === 5, `${cron!.n}`);

  // The tenant, its people and its data.
  tenant = (
    await sql<{ id: string }[]>`
      insert into tenant (id, tenant_id, name) select x, x, ${`E2E jobs ${tag}`} from gen_random_uuid() x
      returning id`
  )[0]!.id;
  const t = tenant;
  const adminUser = await person(t, "admin");
  const dispatcher = await person(t, "dispatcher");
  const technician = await person(t, "technician");

  const [dates] = await sql<
    { today: string; nextMonth: string; monthAfter: string; runAt: string; waitAt: string }[]
  >`
    with d as (select (now() at time zone 'Europe/Sarajevo')::date as today)
    select to_char(today, 'YYYY-MM-DD') as today,
           to_char(date_trunc('month', today) + interval '1 month', 'YYYY-MM-DD') as "nextMonth",
           to_char(date_trunc('month', today) + interval '2 months', 'YYYY-MM-DD') as "monthAfter",
           to_char(date_trunc('month', today) + interval '19 days 2 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "runAt",
           to_char(date_trunc('month', today) + interval '9 days 2 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "waitAt"
      from d`;
  const { today, nextMonth, monthAfter, runAt, waitAt } = dates!;
  const nextPeriod = nextMonth.slice(0, 7);

  const [customer] = await sql<{ id: string }[]>`
    insert into customer (tenant_id, name) values (${t}, ${`E2E customer ${tag}`}) returning id`;
  const property = async (name: string) =>
    (
      await sql<{ id: string }[]>`
        insert into property (tenant_id, customer_id, name, street, city)
        values (${t}, ${customer!.id}, ${`E2E ${name} ${tag}`}, 'Street 1', 'Gradiška') returning id`
    )[0]!.id;
  const pMonthly = await property("monthly");
  const pEnded = await property("ended");
  const [pkg] = await sql<{ id: string }[]>`
    insert into package (tenant_id, name, visits_per_month, included_services, price_cents, currency, active)
    values (${t}, ${`E2E Comfort ${tag}`}, 2, ${["Provjetravanje"]}::text[], 7900, 'EUR', true)
    returning id`;
  const contract = async (propertyId: string, start: string, end: string) =>
    (
      await sql<{ id: string }[]>`
        insert into contract (tenant_id, customer_id, property_id, package_id, start_date, end_date, status)
        values (${t}, ${customer!.id}, ${propertyId}, ${pkg!.id}, ${start}::date, ${end}::date, 'active')
        returning id`
    )[0]!.id;

  // 1. Monthly visits: the contract ends on the 10th of next month, so only next month's first
  //    visit (nominally the 1st) is made; the 16th is after the end. The technician of the
  //    property's last visit is suggested, not assigned.
  console.log("\n-- monthly visits");
  const cMonthly = await contract(pMonthly, today, `${nextMonth.slice(0, 8)}10`);
  await raw(
    (tx) => tx`
      insert into work_order (tenant_id, property_id, type, origin, technician_id, window_from, window_to, status)
      values (${t}, ${pMonthly}, 'visit', 'office', ${technician.id},
              now() - interval '20 days', now() - interval '20 days' + interval '1 hour', 'reviewed')`,
  );
  let since = await now();
  await runJob("monthly_visits", t, waitAt);
  const waiting = await runsOf(t, "monthly_visits", since);
  check(
    "before the 20th: nothing made, waiting for the 20th",
    waiting.length === 1 &&
      waiting[0]!.counts.created === 0 &&
      typeof waiting[0]!.counts.waitingFor === "string",
    JSON.stringify(waiting.map((r) => r.counts)),
  );
  since = await now();
  await runJob("monthly_visits", t, runAt);
  await runJob("monthly_visits", t, runAt);
  const monthly = await runsOf(t, "monthly_visits", since);
  check(
    "on the 20th: one visit made, the second run makes none",
    same(
      monthly.map((r) => [r.status, r.period, r.counts.created]),
      [
        ["succeeded", nextPeriod, 1],
        ["succeeded", nextPeriod, 0],
      ],
    ),
    JSON.stringify(monthly.map((r) => [r.status, r.period, r.counts])),
  );
  const made = await sql<
    {
      visit_number: number;
      status: string;
      technician_id: string | null;
      suggested: string | null;
    }[]
  >`
    select visit_number, status::text as status, technician_id, suggested_technician_id as suggested
      from work_order where contract_id = ${cMonthly} order by visit_number`;
  check(
    "the visit is an unassigned draft with the last visit's technician suggested",
    same(made, [
      { visit_number: 1, status: "draft", technician_id: null, suggested: technician.id },
    ]),
    JSON.stringify(
      made.map((m) => ({
        ...m,
        suggested: m.suggested === technician.id ? "technician" : m.suggested,
      })),
    ),
  );

  // 2. Contract end: a contract that ended yesterday, with next month's visits: an unassigned
  //    draft (cancelled) and a scheduled one (left alone, flagged for the office).
  console.log("\n-- contract end");
  const cEnded = await contract(pEnded, "2026-01-01", monthAfter);
  const visit = async (n: number, scheduled: boolean) =>
    (
      await sql<{ id: string }[]>`
        insert into work_order (tenant_id, property_id, type, origin, contract_id, visit_month, visit_number,
                                technician_id, window_from, window_to)
        values (${t}, ${pEnded}, 'visit', 'package', ${cEnded}, ${nextMonth}::date, ${n},
                ${scheduled ? technician.id : null},
                ${scheduled ? `${nextMonth}T08:00:00Z` : null}::timestamptz,
                ${scheduled ? `${nextMonth}T09:00:00Z` : null}::timestamptz)
        returning id`
    )[0]!.id;
  const draftVisit = await visit(1, false);
  const scheduledVisit = await visit(2, true);
  await raw(
    (tx) =>
      tx`update contract set end_date = (now() at time zone 'Europe/Sarajevo')::date - 1 where id = ${cEnded}`,
  );
  since = await now();
  await runJob("contract_end", t);
  await runJob("contract_end", t);
  const ends = await runsOf(t, "contract_end", since);
  check(
    "the contract is ended once; one draft cancelled, one visit flagged",
    same(
      ends.map((r) => r.counts),
      [
        { ended: 1, cancelledVisits: 1, flaggedVisits: 1 },
        { ended: 0, cancelledVisits: 0, flaggedVisits: 0 },
      ],
    ),
    JSON.stringify(ends.map((r) => r.counts)),
  );
  const visits = await sql<{ id: string; status: string; cancel_reason: string | null }[]>`
    select id, status::text as status, cancel_reason from work_order where contract_id = ${cEnded}`;
  const byId = new Map(visits.map((v) => [v.id, v]));
  check(
    "the unassigned draft is cancelled (contract_ended), the scheduled visit is not",
    byId.get(draftVisit)?.status === "cancelled" &&
      byId.get(draftVisit)?.cancel_reason === "contract_ended" &&
      byId.get(scheduledVisit)?.status === "scheduled",
    JSON.stringify(visits.map((v) => [v.status, v.cancel_reason])),
  );
  const audit = await sql<{ object_type: string; job: string | null; actor: string | null }[]>`
    select object_type, job, actor_id as actor from audit_log
     where tenant_id = ${t} and object_id in (${cEnded}, ${draftVisit}) and job is not null
     order by object_type`;
  check(
    "both changes are audited as the job, without a person",
    same(
      audit.map((a) => [a.object_type, a.job, a.actor]),
      [
        ["contract", "contract_end", null],
        ["work_order", "contract_end", null],
      ],
    ),
    JSON.stringify(audit),
  );
  const flaggedForDispatcher = await asUser(
    dispatcher.claims,
    (tx) =>
      tx<{ work_order_id: string }[]>`select work_order_id from public.visits_after_contract_end()`,
  );
  const flaggedForTechnician = await asUser(
    technician.claims,
    (tx) =>
      tx<{ work_order_id: string }[]>`select work_order_id from public.visits_after_contract_end()`,
  );
  check(
    "the dispatcher sees the flagged visit, the technician sees none",
    same(
      flaggedForDispatcher.map((r) => r.work_order_id),
      [scheduledVisit],
    ) && flaggedForTechnician.length === 0,
    `${flaggedForDispatcher.length} / ${flaggedForTechnician.length}`,
  );

  // 3. Quote reminders: a quote sent with its deadline in 20 hours.
  console.log("\n-- quote reminders");
  const [quote] = await sql<{ id: string; deadline: Date }[]>`
    insert into quote (tenant_id, work_order_id, property_id, status, currency, created_by, sent_at, sent_by,
                       deadline_at, limit_without_approval_cents, emergency_limit_cents)
    values (${t}, ${scheduledVisit}, ${pEnded}, 'sent', 'EUR', ${dispatcher.id}, now() - interval '28 hours',
            ${dispatcher.id}, now() + interval '20 hours', 5000, 15000)
    returning id, deadline_at as deadline`;
  const afterDeadline = new Date(quote!.deadline.getTime() + 5 * 60_000).toISOString();
  since = await now();
  await runJob("quote_reminders", t);
  await runJob("quote_reminders", t);
  await runJob("quote_reminders", t, afterDeadline);
  await runJob("quote_reminders", t, afterDeadline);
  const reminders = await runsOf(t, "quote_reminders", since);
  check(
    "reminder once inside 24 hours, the dispatcher alert once after the deadline",
    same(
      reminders.map((r) => r.counts),
      [
        { reminders: 1, alerts: 0 },
        { reminders: 0, alerts: 0 },
        { reminders: 0, alerts: 1 },
        { reminders: 0, alerts: 0 },
      ],
    ),
    JSON.stringify(reminders.map((r) => r.counts)),
  );
  const unanswered = await asUser(
    dispatcher.claims,
    (tx) =>
      tx<
        { id: string }[]
      >`select id from quote where status = 'sent' and dispatcher_alert_at is not null`,
  );
  check(
    "the dispatcher sees the unanswered quote",
    same(
      unanswered.map((q) => q.id),
      [quote!.id],
    ),
  );

  // 4. Idempotency keys: one expired, one fresh.
  console.log("\n-- idempotency keys");
  await sql`
    insert into api_idempotency (tenant_id, user_id, key, method, path, body_hash, status, response, expires_at)
    values (${t}, ${dispatcher.id}, ${`old-${tag}`}, 'POST', '/api/v1/x', repeat('a', 64), 200, '{}', now() - interval '1 day'),
           (${t}, ${dispatcher.id}, ${`new-${tag}`}, 'POST', '/api/v1/x', repeat('a', 64), 200, '{}', now() + interval '29 days')`;
  since = await now();
  await runJob("idempotency_expiry", t);
  await runJob("idempotency_expiry", t);
  const expiry = await runsOf(t, "idempotency_expiry", since);
  const [keys] = await sql<{ n: number }[]>`
    select count(*)::int as n from api_idempotency where tenant_id = ${t}`;
  check(
    "the expired key is deleted once, the fresh one stays",
    expiry.map((r) => r.counts.keys).join(",") === "1,0" && keys!.n === 1,
    JSON.stringify(expiry.map((r) => r.counts)),
  );

  // 5. Overlap: a run that starts while another holds the job's lock is skipped.
  console.log("\n-- overlap");
  const other = postgres(required("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  try {
    since = await now();
    await sql.begin(async (tx) => {
      await tx`select app.run_job('quote_reminders', now(), ${t}::uuid)`;
      await other`select app.run_job('quote_reminders', now(), ${t}::uuid)`;
    });
  } finally {
    await other.end();
  }
  const overlap = (await runsOf(t, "quote_reminders", since)).map((r) => [r.status, r.error]);
  check(
    "the overlapping run is recorded as skipped",
    overlap.some(([s, e]) => s === "skipped" && e === "overlap") &&
      overlap.some(([s]) => s === "succeeded"),
    JSON.stringify(overlap),
  );

  // 6. Who reads the runs: the tenant's admins only, and only their tenant's.
  console.log("\n-- job_run visibility");
  const forAdmin = await asUser(
    adminUser.claims,
    (tx) => tx<{ tenant_id: string }[]>`select tenant_id from job_run`,
  );
  const forDispatcher = await asUser(
    dispatcher.claims,
    (tx) => tx<{ n: number }[]>`select count(*)::int as n from job_run`,
  );
  check(
    "the admin reads this tenant's runs only; the dispatcher none",
    forAdmin.length > 0 && forAdmin.every((r) => r.tenant_id === t) && forDispatcher[0]!.n === 0,
    `${forAdmin.length} / ${forDispatcher[0]!.n}`,
  );
  const refused = await asUser(adminUser.claims, async (tx) => {
    try {
      await tx`select app.run_job('contract_end')`;
      return "ran";
    } catch (error) {
      return (error as Error).message;
    }
  }).catch((error: Error) => error.message);
  check("an admin cannot run a job", /permission denied/.test(refused), refused);

  // 7. pg_cron's own runs (every 15 minutes for the quote reminders).
  console.log("\n-- pg_cron");
  const cronRuns = await sql<{ jobname: string; status: string; start_time: Date }[]>`
    select j.jobname, d.status, d.start_time from cron.job_run_details d join cron.job j using (jobid)
     where j.jobname like 'pcp-%' order by d.start_time desc limit 5`;
  if (cronRuns.length === 0) {
    console.log("NOTE  pg_cron has not run a job yet (the quote reminders run every 15 minutes)");
  } else {
    check(
      "pg_cron's latest runs succeeded",
      cronRuns.every((r) => r.status === "succeeded"),
      cronRuns.map((r) => `${r.jobname} ${r.status} ${r.start_time.toISOString()}`).join("; "),
    );
  }

  if (withStorage) await storageCleanup(t, pMonthly);
  else console.log("\n-- storage cleanup skipped (--no-storage)");
}

/** The Storage cleanup through pg_cron's path and the deployed function. */
async function storageCleanup(t: string, propertyId: string) {
  console.log("\n-- storage cleanup");
  const [secrets] = await sql<{ url: string | null; secret: string | null }[]>`
    select (select decrypted_secret from vault.decrypted_secrets where name = 'pcp_jobs_function_url') as url,
           (select decrypted_secret from vault.decrypted_secrets where name = 'pcp_jobs_secret') as secret`;
  if (!secrets?.url || !secrets.secret) {
    check("Vault has the function URL and secret (pnpm jobs:setup)", false);
    return;
  }
  const folder = `${t}/${propertyId}/jobs-e2e`;
  const path = (name: string) => `${folder}/${name}.jpg`;
  for (const name of ["orphan", "deleted", "live"]) {
    const up = await admin.storage
      .from(bucket)
      .upload(path(name), new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { contentType: "image/jpeg" });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    objects.push(path(name));
  }
  const uploadedAt = Date.now();
  const [wo] = await sql<{ id: string }[]>`
    select id from work_order where tenant_id = ${t} and property_id = ${propertyId} limit 1`;
  await raw(
    (tx) => tx`
      insert into photo (tenant_id, property_id, work_order_id, storage_path, content_type, size_bytes, deleted_at)
      values (${t}, ${propertyId}, ${wo!.id}, ${path("deleted")}, 'image/jpeg', 4, now() - interval '8 days'),
             (${t}, ${propertyId}, ${wo!.id}, ${path("live")}, 'image/jpeg', 4, null)`,
  );
  const present = async () => {
    const listed = await admin.storage.from(bucket).list(folder, { limit: 10 });
    if (listed.error) throw new Error(`list: ${listed.error.message}`);
    return listed.data.map((o) => o.name.replace(/\.jpg$/, "")).sort();
  };
  const waitForRun = async (since: Date) => {
    for (let i = 0; i < 60; i++) {
      const runs = await runsOf(t, "storage_cleanup", since);
      if (runs.length > 0 && runs.every((r) => r.status !== "running")) return runs;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return runsOf(t, "storage_cleanup", since);
  };

  // pg_cron's path, with the nightly ages: the photo removed 8 days ago goes, the rest stays.
  let since = await now();
  await sql`select app.request_storage_cleanup()`;
  let runs = await waitForRun(since);
  check(
    "pg_net → function: the removed photo's object goes, its row is marked",
    same(
      runs.map((r) => [r.status, r.counts.removed, r.counts.photosMarked]),
      [["succeeded", 1, 1]],
    ),
    JSON.stringify(runs.map((r) => [r.status, r.counts, r.error])),
  );
  check(
    "Storage keeps the live photo and the young upload",
    same(await present(), ["live", "orphan"]),
  );
  const [marked] = await sql<{ n: number }[]>`
    select count(*)::int as n from photo where tenant_id = ${t} and storage_removed_at is not null`;
  check("the removed photo is marked storage_removed_at", marked!.n === 1);

  // The function refuses callers without the secret.
  const anonymous = await fetch(secrets.url, { method: "POST", body: "{}" });
  const wrong = await fetch(secrets.url, {
    method: "POST",
    headers: { "x-pcp-jobs-secret": "wrong" },
    body: "{}",
  });
  const get = await fetch(secrets.url);
  check(
    "the function refuses no secret, a wrong secret and GET",
    anonymous.status === 401 && wrong.status === 401 && get.status === 405,
    `${anonymous.status} ${wrong.status} ${get.status}`,
  );

  // Straight to the function with a 60-second age for unconfirmed uploads (development only).
  const wait = uploadedAt + 65_000 - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  since = await now();
  const call = async () =>
    fetch(secrets.url!, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-pcp-jobs-secret": secrets.secret! },
      body: JSON.stringify({ orphanAgeSeconds: 60 }),
    });
  const first = await call();
  runs = await waitForRun(since);
  check(
    "a short age (development): the unconfirmed upload goes, the live photo stays",
    first.status === 200 &&
      same(
        runs.map((r) => [r.status, r.counts.removed]),
        [["succeeded", 1]],
      ) &&
      same(await present(), ["live"]),
    `${first.status} ${JSON.stringify(runs.map((r) => [r.status, r.counts, r.error]))}`,
  );
  since = await now();
  const second = await call();
  runs = await waitForRun(since);
  check(
    "running it again removes nothing",
    second.status === 200 &&
      same(
        runs.map((r) => [r.status, r.counts.removed]),
        [["succeeded", 0]],
      ),
    JSON.stringify(runs.map((r) => r.counts)),
  );
}

async function cleanup() {
  console.log("\n-- cleanup");
  if (objects.length) {
    const r = await admin.storage.from(bucket).remove(objects);
    console.log(
      r.error
        ? `cleanup FAILED for Storage: ${r.error.message}`
        : "cleanup: Storage objects removed",
    );
  }
  if (tenant) {
    // Every row of the test tenant except the audit log (append-only), with the rules off: the
    // order does not matter because nothing outside the tenant points at it.
    const tables = await sql<{ table_name: string }[]>`
      select c.table_name from information_schema.columns c
        join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
       where c.table_schema = 'public' and c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
         and c.table_name not in ('audit_log', 'tenant')`;
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      for (const { table_name } of tables) {
        await tx`delete from ${tx(table_name)} where tenant_id = ${tenant}`;
      }
      await tx`update tenant set deleted_at = now() where id = ${tenant}`;
    });
    console.log(`cleanup: rows of ${tables.length} tables deleted, test tenant soft-deleted`);
  }
  for (const id of users) {
    const r = await admin.auth.admin.deleteUser(id);
    if (r.error) console.log(`cleanup FAILED for a test user: ${r.error.message}`);
  }
  console.log(`cleanup: ${users.length} test users deleted`);
  if (tenant) {
    const [left] = await sql<{ n: number }[]>`
      select (select count(*) from work_order where tenant_id = ${tenant})
           + (select count(*) from contract where tenant_id = ${tenant})
           + (select count(*) from job_run where tenant_id = ${tenant})
           + (select count(*) from profiles where tenant_id = ${tenant}) as n`;
    console.log(`residue: ${Number(left!.n)} rows`);
  }
}

try {
  await main();
} catch (error) {
  failures++;
  console.log(`FAIL  ${error instanceof Error ? error.message : String(error)}`);
} finally {
  try {
    await cleanup();
  } finally {
    await sql.end();
  }
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
