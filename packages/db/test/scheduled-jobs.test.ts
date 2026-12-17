import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  contracts,
  customers,
  packages,
  people,
  properties,
  seed,
  seedCatalog,
  seedProperties,
  seedWorkOrders,
  technicians,
  tenantA,
  tenantB,
  workOrders,
} from "./fixtures";
import { asOwner, asService, asUser, become, becomeService, createTestDb, rows } from "./harness";

// Scheduled jobs (migration 0033, decided 2026-12-17): the monthly visit generation with a
// suggested technician, the Storage cleanup, the expiry of Idempotency-Key rows, the quote
// reminder states and the end of contracts (with their later draft visits cancelled). Every
// run is recorded in job_run, per tenant; admins read their tenant's runs. Every job is safe
// to run twice. pg_cron calls app.run_job inside the database (not in PGlite: the tests call
// the functions directly, with the time as a parameter).

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
  await seedWorkOrders(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

type Run = {
  tenant_id: string;
  job: string;
  period: string | null;
  status: string;
  counts: Record<string, unknown>;
  error: string | null;
};

const runJob = async (tx: Transaction, job: string, now?: string, tenant?: string) =>
  (
    await rows<{ summary: unknown }>(
      tx,
      "select app.run_job($1::public.job_name, coalesce($2::timestamptz, now()), $3::uuid) as summary",
      [job, now ?? null, tenant ?? null],
    )
  )[0]!.summary;

const runs = (tx: Transaction, job: string) =>
  rows<Run>(
    tx,
    "select tenant_id, job::text, period, status::text, counts, error from job_run where job = $1::public.job_name order by started_at, tenant_id, status::text",
    [job],
  );

const one = async <T>(tx: Transaction, sql: string, params: unknown[] = []) =>
  (await rows<T>(tx, sql, params))[0]!;

/** Runs `fn`; its error message, or "ok", so refusals inside one transaction can be compared. */
async function attempt(tx: Transaction, fn: () => Promise<unknown>): Promise<string> {
  await tx.exec("savepoint attempt");
  try {
    await fn();
    await tx.exec("release savepoint attempt");
    return "ok";
  } catch (error) {
    await tx.exec("rollback to savepoint attempt");
    return (error as Error).message;
  }
}

/** Inserts with triggers and foreign keys off: data a test needs that the rules would refuse. */
async function raw(tx: Transaction, sql: string, params: unknown[] = []) {
  await tx.exec("set local session_replication_role = replica");
  await tx.query(sql, params);
  await tx.exec("set local session_replication_role = origin");
}

describe("job runs: recorded per tenant, read by admins only", () => {
  it("every run writes one row per tenant with its counts", async () => {
    const result = await asOwner(pg, async (tx) => {
      await runJob(tx, "idempotency_expiry");
      return runs(tx, "idempotency_expiry");
    });
    expect(result).toEqual([
      expect.objectContaining({ tenant_id: tenantA, status: "succeeded", error: null }),
      expect.objectContaining({ tenant_id: tenantB, status: "succeeded", error: null }),
    ]);
    expect(result[0]!.counts).toEqual({ keys: 0, runs: 0 });
  });

  it("one tenant only, when asked", async () => {
    const result = await asOwner(pg, async (tx) => {
      await runJob(tx, "idempotency_expiry", undefined, tenantB);
      return runs(tx, "idempotency_expiry");
    });
    expect(result.map((r) => r.tenant_id)).toEqual([tenantB]);
  });

  it("admins of the tenant read its runs; nobody else reads them, nobody writes them", async () => {
    const seen = await asOwner(pg, async (tx) => {
      await runJob(tx, "idempotency_expiry");
      const out: Record<string, string> = {};
      for (const [name, claims] of [
        ["adminA", claimsFor("adminA")],
        ["adminA aal1", claimsFor("adminA", "aal1")],
        ["dispatcherA", claimsFor("dispatcherA")],
        ["technicianA", claimsFor("technicianA")],
        ["owner1", claimsFor("owner1")],
        ["adminB", claimsFor("adminB")],
      ] as const) {
        await become(tx, claims);
        const visible = await rows<{ tenant_id: string }>(tx, "select tenant_id from job_run");
        out[name] = visible.map((r) => (r.tenant_id === tenantA ? "A" : "B")).join(",");
      }
      await become(tx, claimsFor("adminA"));
      out.insert = await attempt(tx, () =>
        tx.query(
          "insert into job_run (tenant_id, job, status, finished_at) values ($1, 'contract_end', 'succeeded', now())",
          [tenantA],
        ),
      );
      out.update = await attempt(tx, () => tx.query("update job_run set status = 'failed'"));
      out.delete = await attempt(tx, () => tx.query("delete from job_run"));
      await becomeService(tx);
      out.serviceRead = String((await rows(tx, "select 1 from job_run")).length);
      out.serviceWrite = await attempt(tx, () => tx.query("update job_run set error = 'x'"));
      return out;
    });
    expect(seen).toEqual({
      adminA: "A",
      "adminA aal1": "",
      dispatcherA: "",
      technicianA: "",
      owner1: "",
      adminB: "B",
      insert: expect.stringMatching(/permission denied/),
      update: expect.stringMatching(/permission denied/),
      delete: expect.stringMatching(/permission denied/),
      serviceRead: "2",
      serviceWrite: expect.stringMatching(/permission denied/),
    });
  });

  it("only the database owner (pg_cron) runs a job", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => runJob(tx, "idempotency_expiry")),
    ).rejects.toThrow(/permission denied for function run_job/);
    await expect(asService(pg, (tx) => runJob(tx, "idempotency_expiry"))).rejects.toThrow(
      /permission denied for function run_job/,
    );
  });

  it("a run still going (younger than an hour) makes an overlapping run skip", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query(
        "insert into api_idempotency (tenant_id, user_id, key, method, path, body_hash, status, response, expires_at) values ($1, $2, 'k-old', 'POST', '/api/v1/x', repeat('a', 64), 200, '{}', now() - interval '1 day')",
        [tenantA, people.technicianA.id],
      );
      await tx.query(
        "insert into job_run (tenant_id, job, status, started_at) values ($1, 'idempotency_expiry', 'running', now() - interval '10 minutes')",
        [tenantA],
      );
      await runJob(tx, "idempotency_expiry", undefined, tenantA);
      return {
        runs: (await runs(tx, "idempotency_expiry")).map((r) => `${r.status}:${r.error ?? ""}`),
        keys: (await rows(tx, "select 1 from api_idempotency where key = 'k-old'")).length,
      };
    });
    expect(result).toEqual({ runs: ["running:", "skipped:overlap"], keys: 1 });
  });

  it("a run left 'running' for over an hour is marked failed, and the job runs", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query(
        "insert into job_run (tenant_id, job, status, started_at) values ($1, 'idempotency_expiry', 'running', now() - interval '2 hours')",
        [tenantA],
      );
      await runJob(tx, "idempotency_expiry", undefined, tenantA);
      return (await runs(tx, "idempotency_expiry")).map((r) => `${r.status}:${r.error ?? ""}`);
    });
    expect(result).toEqual(["failed:abandoned", "succeeded:"]);
  });

  it("a failing tenant is recorded as failed and rolled back; the other tenants still run", async () => {
    const result = await asOwner(pg, async (tx) => {
      for (const [tenant, user] of [
        [tenantA, people.technicianA.id],
        [tenantB, people.adminB.id],
      ]) {
        await tx.query(
          "insert into api_idempotency (tenant_id, user_id, key, method, path, body_hash, status, response, expires_at) values ($1, $2, 'k-old', 'POST', '/api/v1/x', repeat('a', 64), 200, '{}', now() - interval '1 day')",
          [tenant, user],
        );
      }
      await tx.exec(`
        create function public.test_refuse_b() returns trigger language plpgsql as $$
        begin
          if old.tenant_id = '${tenantB}' then raise exception 'disk full'; end if;
          return old;
        end $$;
        create trigger refuse_b before delete on api_idempotency for each row execute function public.test_refuse_b();
      `);
      await runJob(tx, "idempotency_expiry");
      return {
        runs: (await runs(tx, "idempotency_expiry")).map(
          (r) => `${r.tenant_id === tenantA ? "A" : "B"}:${r.status}:${r.error ?? ""}`,
        ),
        left: (
          await rows<{ tenant_id: string }>(
            tx,
            "select tenant_id from api_idempotency where key = 'k-old'",
          )
        ).map((r) => (r.tenant_id === tenantA ? "A" : "B")),
      };
    });
    expect(result).toEqual({ runs: ["A:succeeded:", "B:failed:disk full"], left: ["B"] });
  });

  it("storage cleanup is not run by run_job (it needs the Storage API)", async () => {
    await expect(asOwner(pg, (tx) => runJob(tx, "storage_cleanup"))).rejects.toThrow(
      /request_storage_cleanup/,
    );
  });
});

describe("expiry of Idempotency-Key rows and old job runs", () => {
  it("deletes expired keys and runs older than 90 days, of each tenant", async () => {
    const result = await asOwner(pg, async (tx) => {
      for (const [key, expires] of [
        ["expired", "now() - interval '1 minute'"],
        ["fresh", "now() + interval '1 day'"],
      ]) {
        await tx.query(
          `insert into api_idempotency (tenant_id, user_id, key, method, path, body_hash, status, response, expires_at) values ($1, $2, $3, 'POST', '/api/v1/x', repeat('a', 64), 200, '{}', ${expires})`,
          [tenantA, people.technicianA.id, key],
        );
      }
      await tx.query(
        "insert into job_run (tenant_id, job, status, started_at, finished_at) values ($1, 'contract_end', 'succeeded', now() - interval '91 days', now() - interval '91 days'), ($1, 'contract_end', 'succeeded', now() - interval '89 days', now() - interval '89 days')",
        [tenantA],
      );
      await runJob(tx, "idempotency_expiry", undefined, tenantA);
      await runJob(tx, "idempotency_expiry", undefined, tenantA);
      return {
        keys: (await rows<{ key: string }>(tx, "select key from api_idempotency")).map(
          (r) => r.key,
        ),
        oldRuns: (await runs(tx, "contract_end")).length,
        counts: (await runs(tx, "idempotency_expiry")).map((r) => r.counts),
      };
    });
    expect(result).toEqual({
      keys: ["fresh"],
      oldRuns: 1,
      counts: [
        { keys: 1, runs: 1 },
        { keys: 0, runs: 0 },
      ],
    });
  });
});

describe("monthly visits on the 20th, with a suggested technician", () => {
  type Visit = {
    contract_id: string;
    visit_number: number;
    status: string;
    technician_id: string | null;
    suggested_technician_id: string | null;
  };
  const visitsOf = (tx: Transaction, month: string) =>
    rows<Visit>(
      tx,
      "select contract_id, visit_number, status::text, technician_id, suggested_technician_id from work_order where visit_month = $1 and deleted_at is null order by tenant_id, contract_id, visit_number",
      [month],
    );
  // 20 January 2030, 03:00 in Sarajevo.
  const jan20 = "2030-01-20T02:00:00Z";

  it("generates next month's visits as unassigned drafts, suggesting the last visit's technician", async () => {
    const result = await asOwner(pg, async (tx) => {
      await runJob(tx, "monthly_visits", jan20);
      return { visits: await visitsOf(tx, "2030-02-01"), runs: await runs(tx, "monthly_visits") };
    });
    // p1's last visit (wo1, 8 January) was technicianA's; p2 and tenant B's house have none.
    expect(result.visits).toEqual([
      {
        contract_id: contracts.basicP1.id,
        visit_number: 1,
        status: "draft",
        technician_id: null,
        suggested_technician_id: people.technicianA.id,
      },
      ...[1, 2].map((n) => ({
        contract_id: contracts.comfortP2.id,
        visit_number: n,
        status: "draft",
        technician_id: null,
        suggested_technician_id: null,
      })),
      {
        contract_id: contracts.contractB.id,
        visit_number: 1,
        status: "draft",
        technician_id: null,
        suggested_technician_id: null,
      },
    ]);
    expect(result.runs).toEqual([
      expect.objectContaining({ tenant_id: tenantA, period: "2030-02", counts: { created: 3 } }),
      expect.objectContaining({ tenant_id: tenantB, period: "2030-02", counts: { created: 1 } }),
    ]);
  });

  it("running twice (or every day until the month ends) creates nothing new", async () => {
    const result = await asOwner(pg, async (tx) => {
      await runJob(tx, "monthly_visits", jan20);
      await runJob(tx, "monthly_visits", jan20);
      await runJob(tx, "monthly_visits", "2030-01-31T12:00:00Z");
      return {
        visits: (await visitsOf(tx, "2030-02-01")).length,
        created: (await runs(tx, "monthly_visits"))
          .filter((r) => r.tenant_id === tenantA)
          .map((r) => r.counts.created),
      };
    });
    expect(result).toEqual({ visits: 4, created: [3, 0, 0] });
  });

  it("does nothing before the 20th (local time)", async () => {
    const result = await asOwner(pg, async (tx) => {
      // 19 January, 23:30 in Sarajevo.
      await runJob(tx, "monthly_visits", "2030-01-19T22:30:00Z");
      return {
        visits: (await visitsOf(tx, "2030-02-01")).length,
        counts: (await runs(tx, "monthly_visits")).map((r) => r.counts),
      };
    });
    expect(result).toEqual({
      visits: 0,
      counts: [
        { created: 0, waitingFor: "2030-01-20" },
        { created: 0, waitingFor: "2030-01-20" },
      ],
    });
  });

  it("suggests the technician of the most recent visit who is still an active technician", async () => {
    const suggested = await asOwner(pg, async (tx) => {
      // A later visit by a technician who has since been removed, and a cancelled one by
      // technician2: neither counts. A later visit by technician2 does.
      await raw(
        tx,
        "insert into work_order (tenant_id, property_id, type, status, technician_id, window_from, window_to) values ($1, $2, 'visit', 'completed', $3, '2030-01-12T08:00:00Z', '2030-01-12T09:00:00Z')",
        [tenantA, properties.p1.id, technicians.retired.id],
      );
      await raw(
        tx,
        "insert into work_order (tenant_id, property_id, type, status, cancel_reason, technician_id, window_from, window_to) values ($1, $2, 'visit', 'cancelled', 'x', $3, '2030-01-14T08:00:00Z', '2030-01-14T09:00:00Z')",
        [tenantA, properties.p1.id, technicians.technician2.id],
      );
      await tx.query(
        "insert into work_order (tenant_id, property_id, type, technician_id) values ($1, $2, 'intervention', $3)",
        [tenantA, properties.p1.id, technicians.technician2.id],
      );
      await runJob(tx, "monthly_visits", jan20, tenantA);
      const first = (await visitsOf(tx, "2030-02-01"))[0]!.suggested_technician_id;
      await tx.query(
        "insert into work_order (tenant_id, property_id, type, technician_id, window_from, window_to) values ($1, $2, 'visit', $3, '2030-01-16T08:00:00Z', '2030-01-16T09:00:00Z')",
        [tenantA, properties.p1.id, technicians.technician2.id],
      );
      await runJob(tx, "monthly_visits", "2030-02-20T02:00:00Z", tenantA);
      const second = (await visitsOf(tx, "2030-03-01"))[0]!.suggested_technician_id;
      return { first, second };
    });
    expect(suggested).toEqual({
      first: people.technicianA.id,
      second: technicians.technician2.id,
    });
  });

  it("the office's 'Generiši posjete' suggests too", async () => {
    const visits = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("select public.generate_monthly_visits('2030-02-01')");
      return visitsOf(tx, "2030-02-01");
    });
    expect(visits[0]!.suggested_technician_id).toBe(people.technicianA.id);
  });

  it("a suggestion is not an assignment: the technician does not see the visit until assigned", async () => {
    const result = await asOwner(pg, async (tx) => {
      await runJob(tx, "monthly_visits", jan20, tenantA);
      const [{ id }] = (await rows<{ id: string }>(
        tx,
        "select id from work_order where contract_id = $1 and visit_month = '2030-02-01'",
        [contracts.basicP1.id],
      )) as [{ id: string }];
      await become(tx, claimsFor("technicianA"));
      const before = (await rows(tx, "select 1 from work_order where id = $1", [id])).length;
      // The dispatcher's one click: the suggestion becomes the assignment; with a time it is
      // scheduled, and only then the technician sees it.
      await become(tx, claimsFor("dispatcherA"));
      const assigned = await one<{ status: string; technician_id: string }>(
        tx,
        "update work_order set technician_id = suggested_technician_id, window_from = '2030-02-05T08:00:00Z', window_to = '2030-02-05T09:00:00Z' where id = $1 returning status::text, technician_id",
        [id],
      );
      await become(tx, claimsFor("technicianA"));
      const after = (await rows(tx, "select 1 from work_order where id = $1", [id])).length;
      return { before, assigned, after };
    });
    expect(result).toEqual({
      before: 0,
      assigned: { status: "scheduled", technician_id: people.technicianA.id },
      after: 1,
    });
  });

  it("a suggestion must be an active technician of the tenant", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const out: Record<string, string> = {};
      for (const [name, id] of [
        ["dispatcher", people.dispatcherA.id],
        ["removed", technicians.retired.id],
        ["other tenant", technicians.technicianB.id],
        ["technician2", technicians.technician2.id],
      ] as const) {
        out[name] = await attempt(tx, () =>
          tx.query("update work_order set suggested_technician_id = $2 where id = $1", [
            workOrders.wo2.id,
            id,
          ]),
        );
      }
      return out;
    });
    expect(result).toEqual({
      dispatcher: expect.stringMatching(/active technician/),
      removed: expect.stringMatching(/active technician/),
      "other tenant": expect.stringMatching(/foreign key|active technician/),
      technician2: "ok",
    });
  });

  it("a contract ending during next month gets only the visits before its end date", async () => {
    // Comfort on p2: 2 visits a month (around the 1st and the 16th), ends 15 March 2030.
    const result = await asOwner(pg, async (tx) => {
      await runJob(tx, "monthly_visits", "2030-02-20T02:00:00Z", tenantA);
      return (await visitsOf(tx, "2030-03-01"))
        .filter((v) => v.contract_id === contracts.comfortP2.id)
        .map((v) => v.visit_number);
    });
    expect(result).toEqual([1]);
  });
});

describe("contracts whose end date has passed are ended, their later draft visits cancelled", () => {
  /**
   * An active contract on p2 (Comfort, 2 visits a month) that ended on 1 December 2026, with its
   * visits: December's first (on or before the end date), December's second (after it, an
   * unassigned draft), January's first (a draft with a technician) and January's second
   * (scheduled). The end date is put in place with the rules off: in this database it is
   * already in the past, which the rules would turn into "ended" at once.
   */
  async function endedContract(tx: Transaction) {
    const [{ id }] = (await rows<{ id: string }>(
      tx,
      "insert into contract (tenant_id, customer_id, property_id, package_id, start_date, end_date, status) values ($1, $2, $3, $4, '2026-01-01', '2027-12-31', 'active') returning id",
      [tenantA, customers.c2.id, properties.p2.id, packages.comfort.id],
    )) as [{ id: string }];
    const insertVisit = (month: string, n: number, extra = "", values: unknown[] = []) =>
      rows<{ id: string }>(
        tx,
        `insert into work_order (tenant_id, property_id, type, origin, contract_id, visit_month, visit_number${extra ? ", " + extra : ""}) values ($1, $2, 'visit', 'package', $3, $4, $5${values.map((_, i) => `, $${i + 6}`).join("")}) returning id`,
        [tenantA, properties.p2.id, id, month, n, ...values],
      );
    const ids = {
      decFirst: (await insertVisit("2026-12-01", 1))[0]!.id,
      decSecond: (await insertVisit("2026-12-01", 2))[0]!.id,
      janAssigned: (
        await insertVisit("2027-01-01", 1, "technician_id", [people.technicianA.id])
      )[0]!.id,
      janScheduled: (
        await insertVisit("2027-01-01", 2, "technician_id, window_from, window_to", [
          people.technicianA.id,
          "2027-01-20T08:00:00Z",
          "2027-01-20T09:00:00Z",
        ])
      )[0]!.id,
    };
    await raw(tx, "update contract set end_date = '2026-12-01' where id = $1", [id]);
    return { contract: id, ...ids };
  }

  const statusOf = async (tx: Transaction, ids: Record<string, string>) => {
    const out: Record<string, string> = {};
    for (const [name, id] of Object.entries(ids)) {
      if (name === "contract") continue;
      const row = await one<{ status: string; cancel_reason: string | null }>(
        tx,
        "select status::text, cancel_reason from work_order where id = $1",
        [id],
      );
      out[name] = row.cancel_reason ? `${row.status}:${row.cancel_reason}` : row.status;
    }
    return out;
  };

  it("ends the contract, cancels the unassigned drafts after the end date and flags the rest", async () => {
    const result = await asOwner(pg, async (tx) => {
      const ids = await endedContract(tx);
      await runJob(tx, "contract_end");
      return {
        contract: (
          await one<{ status: string }>(tx, "select status::text from contract where id = $1", [
            ids.contract,
          ])
        ).status,
        visits: await statusOf(tx, ids),
        runs: (await runs(tx, "contract_end")).map((r) => r.counts),
      };
    });
    expect(result).toEqual({
      contract: "ended",
      visits: {
        decFirst: "draft",
        decSecond: "cancelled:contract_ended",
        janAssigned: "draft",
        janScheduled: "scheduled",
      },
      runs: [
        { ended: 1, cancelledVisits: 1, flaggedVisits: 2 },
        { ended: 0, cancelledVisits: 0, flaggedVisits: 0 },
      ],
    });
  });

  it("is safe to run twice", async () => {
    const result = await asOwner(pg, async (tx) => {
      await endedContract(tx);
      await runJob(tx, "contract_end", undefined, tenantA);
      await runJob(tx, "contract_end", undefined, tenantA);
      return (await runs(tx, "contract_end")).map((r) => r.counts);
    });
    expect(result).toEqual([
      { ended: 1, cancelledVisits: 1, flaggedVisits: 2 },
      { ended: 0, cancelledVisits: 0, flaggedVisits: 0 },
    ]);
  });

  it("the audit log records the end and the cancellation as done by the job (no user)", async () => {
    const entries = await asOwner(pg, async (tx) => {
      const ids = await endedContract(tx);
      await runJob(tx, "contract_end", undefined, tenantA);
      return rows<{
        object_type: string;
        actor_id: string | null;
        job: string;
        new_values: unknown;
      }>(
        tx,
        "select object_type, actor_id, job, new_values from audit_log where object_id in ($1, $2) and action = 'update' order by object_type",
        [ids.contract, ids.decSecond],
      );
    });
    expect(entries).toEqual([
      {
        object_type: "contract",
        actor_id: null,
        job: "contract_end",
        new_values: { status: "ended" },
      },
      {
        object_type: "work_order",
        actor_id: null,
        job: "contract_end",
        new_values: { status: "cancelled", cancel_reason: "contract_ended" },
      },
    ]);
  });

  it("an admin ending a contract by its end date cancels the same visits, audited as the admin", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query("select public.generate_monthly_visits('2030-01-01')");
      await tx.query("select public.generate_monthly_visits('2030-02-01')");
      await become(tx, claimsFor("adminA"));
      await tx.query("update contract set end_date = '2030-01-31' where id = $1", [
        contracts.basicP1.id,
      ]);
      await tx.exec("reset role");
      const visits = await rows<{ month: string; status: string; cancel_reason: string | null }>(
        tx,
        "select to_char(visit_month, 'YYYY-MM') as month, status::text, cancel_reason from work_order where contract_id = $1 order by visit_month",
        [contracts.basicP1.id],
      );
      const audit = await one<{ actor_id: string; job: string | null }>(
        tx,
        "select a.actor_id, a.job from audit_log a join work_order w on w.id = a.object_id where w.contract_id = $1 and w.status = 'cancelled' and a.action = 'update'",
        [contracts.basicP1.id],
      );
      return { visits, audit };
    });
    expect(result).toEqual({
      visits: [
        { month: "2030-01", status: "draft", cancel_reason: null },
        { month: "2030-02", status: "cancelled", cancel_reason: "contract_ended" },
      ],
      audit: { actor_id: people.adminA.id, job: null },
    });
  });

  it("the office sees the visits planned after their contract's end; others see none", async () => {
    const result = await asOwner(pg, async (tx) => {
      const ids = await endedContract(tx);
      await runJob(tx, "contract_end", undefined, tenantA);
      const out: Record<string, string[]> = {};
      for (const [name, claims] of [
        ["dispatcherA", claimsFor("dispatcherA")],
        ["adminA", claimsFor("adminA")],
        ["technicianA", claimsFor("technicianA")],
        ["owner1", claimsFor("owner1")],
        ["adminB", claimsFor("adminB")],
      ] as const) {
        await become(tx, claims);
        const list = await rows<{ work_order_id: string }>(
          tx,
          "select work_order_id from public.visits_after_contract_end() order by window_from nulls first",
        );
        out[name] = list.map((r) =>
          r.work_order_id === ids.janAssigned
            ? "janAssigned"
            : r.work_order_id === ids.janScheduled
              ? "janScheduled"
              : r.work_order_id,
        );
      }
      return out;
    });
    expect(result).toEqual({
      dispatcherA: ["janAssigned", "janScheduled"],
      adminA: ["janAssigned", "janScheduled"],
      technicianA: [],
      owner1: [],
      adminB: [],
    });
  });

  it("the end is taken over only as it is: other changes to an ended contract stay refused", async () => {
    const result = await asOwner(pg, async (tx) => {
      const ids = await endedContract(tx);
      return attempt(tx, () =>
        tx.query("update contract set status = 'ended', notes = 'x' where id = $1", [ids.contract]),
      );
    });
    expect(result).toMatch(/An ended contract cannot be changed/);
  });

  it("a contract whose end date is today or later stays active", async () => {
    const result = await asOwner(pg, async (tx) => {
      await raw(
        tx,
        "update contract set end_date = (now() at time zone 'Europe/Sarajevo')::date where id = $1",
        [contracts.basicP1.id],
      );
      await runJob(tx, "contract_end", undefined, tenantA);
      return (
        await one<{ status: string }>(tx, "select status::text from contract where id = $1", [
          contracts.basicP1.id,
        ])
      ).status;
    });
    expect(result).toBe("active");
  });
});

describe("quote reminder states (until notifications exist)", () => {
  async function sentQuote(tx: Transaction, deadline: string, status = "sent") {
    const [{ id }] = (await rows<{ id: string }>(
      tx,
      `insert into quote (tenant_id, work_order_id, property_id, status, currency, created_by, sent_at, sent_by, deadline_at, limit_without_approval_cents, emergency_limit_cents${status === "withdrawn" ? ", withdrawn_at" : ""})
       values ($1, $2, $3, $4, 'EUR', $5, $6::timestamptz - interval '48 hours', $5, $6, 5000, 15000${status === "withdrawn" ? ", now()" : ""}) returning id`,
      [tenantA, workOrders.wo2.id, properties.p2.id, status, people.dispatcherA.id, deadline],
    )) as [{ id: string }];
    return id;
  }
  const stateOf = (tx: Transaction, id: string) =>
    one<{ owner_reminder_at: string | null; dispatcher_alert_at: string | null }>(
      tx,
      "select to_char(owner_reminder_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI') as owner_reminder_at, to_char(dispatcher_alert_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI') as dispatcher_alert_at from quote where id = $1",
      [id],
    );

  it("records the owner reminder 24 h before the deadline and the dispatcher alert at it, once", async () => {
    const result = await asOwner(pg, async (tx) => {
      const id = await sentQuote(tx, "2030-01-10T12:00:00Z");
      const steps: unknown[] = [];
      for (const now of [
        "2030-01-09T11:59:00Z",
        "2030-01-09T12:00:00Z",
        "2030-01-09T18:00:00Z",
        "2030-01-10T12:05:00Z",
        "2030-01-11T00:00:00Z",
      ]) {
        await runJob(tx, "quote_reminders", now, tenantA);
        steps.push(await stateOf(tx, id));
      }
      return {
        steps,
        counts: (await runs(tx, "quote_reminders")).map((r) => r.counts),
      };
    });
    const reminded = "2030-01-09T12:00";
    expect(result).toEqual({
      steps: [
        { owner_reminder_at: null, dispatcher_alert_at: null },
        { owner_reminder_at: reminded, dispatcher_alert_at: null },
        { owner_reminder_at: reminded, dispatcher_alert_at: null },
        { owner_reminder_at: reminded, dispatcher_alert_at: "2030-01-10T12:05" },
        { owner_reminder_at: reminded, dispatcher_alert_at: "2030-01-10T12:05" },
      ],
      counts: [
        { reminders: 0, alerts: 0 },
        { reminders: 1, alerts: 0 },
        { reminders: 0, alerts: 0 },
        { reminders: 0, alerts: 1 },
        { reminders: 0, alerts: 0 },
      ],
    });
  });

  it("a run after the deadline records both at once; decided or withdrawn quotes are left alone", async () => {
    const result = await asOwner(pg, async (tx) => {
      const late = await sentQuote(tx, "2030-01-10T12:00:00Z");
      const withdrawn = await sentQuote(tx, "2030-01-10T12:00:00Z", "withdrawn");
      await runJob(tx, "quote_reminders", "2030-01-12T00:00:00Z", tenantA);
      return { late: await stateOf(tx, late), withdrawn: await stateOf(tx, withdrawn) };
    });
    expect(result).toEqual({
      late: { owner_reminder_at: "2030-01-12T00:00", dispatcher_alert_at: "2030-01-12T00:00" },
      withdrawn: { owner_reminder_at: null, dispatcher_alert_at: null },
    });
  });

  it("both are audited as done by the job", async () => {
    const entries = await asOwner(pg, async (tx) => {
      const id = await sentQuote(tx, "2030-01-10T12:00:00Z");
      await runJob(tx, "quote_reminders", "2030-01-12T00:00:00Z", tenantA);
      return rows<{ actor_id: string | null; job: string; keys: string[] }>(
        tx,
        "select actor_id, job, array(select jsonb_object_keys(new_values) order by 1) as keys from audit_log where object_id = $1 and action = 'update'",
        [id],
      );
    });
    expect(entries).toEqual([
      {
        actor_id: null,
        job: "quote_reminders",
        keys: ["dispatcher_alert_at", "owner_reminder_at"],
      },
    ]);
  });

  it("nobody else sets them", async () => {
    const result = await asOwner(pg, async (tx) => {
      const id = await sentQuote(tx, "2030-01-10T12:00:00Z");
      await become(tx, claimsFor("dispatcherA"));
      const office = await attempt(tx, () =>
        tx.query("update quote set dispatcher_alert_at = now() where id = $1", [id]),
      );
      await becomeService(tx);
      const service = await attempt(tx, () =>
        tx.query("update quote set dispatcher_alert_at = now() where id = $1", [id]),
      );
      return { office, service };
    });
    expect(result).toEqual({
      office: expect.stringMatching(/permission denied/),
      service: expect.stringMatching(/permission denied/),
    });
  });
});

describe("Storage cleanup: candidates, results and runs (the Edge Function's side)", () => {
  const day = 24 * 60 * 60;
  type Candidate = { bucket: string; path: string; photo_id: string | null };

  /** Objects and rows of tenant A (and one of tenant B), with their ages in seconds. */
  async function storageFixture(tx: Transaction) {
    const object = (bucket: string, name: string, ageSeconds: number) =>
      tx.query(
        "insert into storage.objects (bucket_id, name, created_at) values ($1, $2, now() - make_interval(secs => $3))",
        [bucket, name, ageSeconds],
      );
    const a = `${tenantA}/${properties.p1.id}`;
    const photo = async (path: string, deletedAgo: number | null, removed = false) => {
      const [{ id }] = (await rows<{ id: string }>(
        tx,
        `insert into photo (tenant_id, property_id, work_order_id, storage_path, content_type, size_bytes, deleted_at, storage_removed_at)
         values ($1, $2, $3, $4, 'image/jpeg', 1, ${deletedAgo === null ? "null" : "now() - make_interval(secs => $5)"}, ${removed ? "now()" : "null"}) returning id`,
        [
          tenantA,
          properties.p1.id,
          workOrders.wo1.id,
          path,
          ...(deletedAgo === null ? [] : [deletedAgo]),
        ],
      )) as [{ id: string }];
      return id;
    };
    await tx.exec("set local session_replication_role = replica");
    await object("property-photos", `${a}/orphan-old.jpg`, 2 * day);
    await object("property-photos", `${a}/orphan-new.jpg`, 3600);
    await object("property-photos", `${a}/live.jpg`, 30 * day);
    await photo(`${a}/live.jpg`, null);
    await object("property-photos", `${a}/deleted-old.jpg`, 30 * day);
    const deletedOld = await photo(`${a}/deleted-old.jpg`, 8 * day);
    await object("property-photos", `${a}/deleted-new.jpg`, 30 * day);
    await photo(`${a}/deleted-new.jpg`, 3 * day);
    await photo(`${a}/deleted-gone.jpg`, 30 * day, true);
    await object("approval-evidence", `${a}/quotes/q/orphan.pdf`, 2 * day);
    await object("approval-evidence", `${a}/quotes/q/kept.pdf`, 30 * day);
    await tx.query(
      "insert into approval_evidence (tenant_id, quote_id, property_id, storage_path, content_type, size_bytes, uploaded_by, deleted_at) values ($1, gen_random_uuid(), $2, $3, 'application/pdf', 1, $4, now() - interval '30 days')",
      [tenantA, properties.p1.id, `${a}/quotes/q/kept.pdf`, people.dispatcherA.id],
    );
    await object("property-photos", `${tenantB}/${properties.pB.id}/orphan-b.jpg`, 2 * day);
    await object("avatars", `${a}/other-bucket.jpg`, 2 * day);
    await tx.exec("set local session_replication_role = origin");
    return { a, deletedOld };
  }

  const begin = (tx: Transaction) =>
    rows<{ run_id: string; tenant_id: string }>(
      tx,
      "select run_id, tenant_id from public.storage_cleanup_begin() order by tenant_id",
    );
  const candidates = (tx: Transaction, run: string, orphanAge?: string, deletedAge?: string) =>
    rows<Candidate>(
      tx,
      "select bucket, path, photo_id from public.storage_cleanup_candidates($1, 500, coalesce($2::interval, interval '1 day'), coalesce($3::interval, interval '7 days')) order by bucket, path",
      [run, orphanAge ?? null, deletedAge ?? null],
    );

  it("lists the tenant's objects without a row (older than a day) and removed photos (after 7 days)", async () => {
    const result = await asOwner(pg, async (tx) => {
      const { a, deletedOld } = await storageFixture(tx);
      await becomeService(tx);
      const started = await begin(tx);
      const runA = started.find((r) => r.tenant_id === tenantA)!.run_id;
      return { a, deletedOld, list: await candidates(tx, runA), tenants: started.length };
    });
    expect(result.tenants).toBe(2);
    expect(result.list).toEqual([
      { bucket: "approval-evidence", path: `${result.a}/quotes/q/orphan.pdf`, photo_id: null },
      {
        bucket: "property-photos",
        path: `${result.a}/deleted-old.jpg`,
        photo_id: result.deletedOld,
      },
      { bucket: "property-photos", path: `${result.a}/orphan-old.jpg`, photo_id: null },
    ]);
  });

  it("finishing marks the removed photos and records the run; they are not listed again", async () => {
    const result = await asOwner(pg, async (tx) => {
      const { a, deletedOld } = await storageFixture(tx);
      await becomeService(tx);
      const runA = (await begin(tx)).find((r) => r.tenant_id === tenantA)!.run_id;
      const list = await candidates(tx, runA);
      await tx.query("select public.storage_cleanup_finish($1, $2, $3::jsonb, null)", [
        runA,
        list.map((c) => c.path),
        JSON.stringify({ removed: list.length, failed: 0 }),
      ]);
      await tx.exec("reset role");
      const photo = await one<{ removed: boolean }>(
        tx,
        "select storage_removed_at is not null as removed from photo where id = $1",
        [deletedOld],
      );
      const run = (await runs(tx, "storage_cleanup")).find((r) => r.tenant_id === tenantA)!;
      // The objects are gone once the Storage API removed them.
      await tx.query("delete from storage.objects where name = any($1)", [list.map((c) => c.path)]);
      await becomeService(tx);
      const runAgain = (await begin(tx)).find((r) => r.tenant_id === tenantA)!.run_id;
      return { a, photo, run, again: await candidates(tx, runAgain) };
    });
    expect(result.photo).toEqual({ removed: true });
    expect(result.run).toEqual(
      expect.objectContaining({
        status: "succeeded",
        counts: { removed: 3, failed: 0, photosMarked: 1 },
        error: null,
      }),
    );
    expect(result.again).toEqual([]);
  });

  it("a failed removal is recorded as failed; its objects stay candidates", async () => {
    const result = await asOwner(pg, async (tx) => {
      await storageFixture(tx);
      await becomeService(tx);
      const runA = (await begin(tx)).find((r) => r.tenant_id === tenantA)!.run_id;
      await tx.query(
        "select public.storage_cleanup_finish($1, '{}', $2::jsonb, 'Storage API: 503')",
        [runA, JSON.stringify({ removed: 0, failed: 3 })],
      );
      await tx.exec("reset role");
      const run = (await runs(tx, "storage_cleanup")).find((r) => r.tenant_id === tenantA)!;
      await becomeService(tx);
      const runAgain = (await begin(tx)).find((r) => r.tenant_id === tenantA)!.run_id;
      return { run, again: (await candidates(tx, runAgain)).length };
    });
    expect(result.run).toEqual(
      expect.objectContaining({ status: "failed", error: "Storage API: 503" }),
    );
    expect(result.again).toBe(3);
  });

  it("an overlapping start skips the tenants whose cleanup is still running", async () => {
    const result = await asOwner(pg, async (tx) => {
      await becomeService(tx);
      const first = await begin(tx);
      const second = await begin(tx);
      await tx.exec("reset role");
      return {
        first: first.length,
        second: second.length,
        statuses: (await runs(tx, "storage_cleanup")).map((r) => r.status).sort(),
      };
    });
    expect(result).toEqual({
      first: 2,
      second: 0,
      statuses: ["running", "running", "skipped", "skipped"],
    });
  });

  it("only a running storage cleanup lists candidates, and finishes once", async () => {
    const result = await asOwner(pg, async (tx) => {
      await becomeService(tx);
      const runA = (await begin(tx)).find((r) => r.tenant_id === tenantA)!.run_id;
      await tx.query("select public.storage_cleanup_finish($1, '{}', '{}'::jsonb, null)", [runA]);
      return {
        list: await attempt(tx, () => candidates(tx, runA)),
        finish: await attempt(tx, () =>
          tx.query("select public.storage_cleanup_finish($1, '{}', '{}'::jsonb, null)", [runA]),
        ),
        unknown: await attempt(tx, () => candidates(tx, people.adminA.id)),
      };
    });
    expect(result).toEqual({
      list: expect.stringMatching(/not a running storage cleanup/),
      finish: expect.stringMatching(/not a running storage cleanup/),
      unknown: expect.stringMatching(/not a running storage cleanup/),
    });
  });

  it("shorter ages are accepted only by a database marked as development", async () => {
    const result = await asOwner(pg, async (tx) => {
      await storageFixture(tx);
      const listWith = async () => {
        await becomeService(tx);
        const runA = (await begin(tx)).find((r) => r.tenant_id === tenantA)!.run_id;
        const list = await candidates(tx, runA, "1 minute", "1 minute");
        await tx.query("select public.storage_cleanup_finish($1, '{}', '{}'::jsonb, null)", [runA]);
        await tx.exec("reset role");
        return list.length;
      };
      const unmarked = await listWith();
      await tx.query("insert into app.deployment (environment) values ('production')");
      const production = await listWith();
      await tx.query("update app.deployment set environment = 'development'");
      const development = await listWith();
      return { unmarked, production, development };
    });
    // Development also takes the new orphan and the photo removed 3 days ago.
    expect(result).toEqual({ unmarked: 3, production: 3, development: 5 });
  });

  it("the Edge Function's functions are for the service role only", async () => {
    for (const claims of [claimsFor("adminA")]) {
      await expect(asUser(pg, claims, (tx) => begin(tx))).rejects.toThrow(/permission denied/);
    }
  });

  it("asking for a cleanup without pg_net or the Vault secrets records a failed run per tenant", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query("select app.request_storage_cleanup()");
      return (await runs(tx, "storage_cleanup")).map((r) => `${r.status}:${r.error}`);
    });
    expect(result).toEqual([
      "failed:not configured: pg_net, Vault secret pcp_jobs_function_url or pcp_jobs_secret missing",
      "failed:not configured: pg_net, Vault secret pcp_jobs_function_url or pcp_jobs_secret missing",
    ]);
  });
});

describe("the environment marker", () => {
  it("is unknown until set, holds one of three values and one row", async () => {
    const result = await asOwner(pg, async (tx) => {
      const before = (await one<{ env: string }>(tx, "select app.environment() as env")).env;
      await tx.query("insert into app.deployment (environment) values ('development')");
      const after = (await one<{ env: string }>(tx, "select app.environment() as env")).env;
      const second = await attempt(tx, () =>
        tx.query("insert into app.deployment (environment) values ('production')"),
      );
      const wrong = await attempt(tx, () =>
        tx.query("update app.deployment set environment = 'prod'"),
      );
      return { before, after, second, wrong };
    });
    expect(result).toEqual({
      before: "unknown",
      after: "development",
      second: expect.stringMatching(/duplicate key/),
      wrong: expect.stringMatching(/check constraint/),
    });
  });

  it("is not readable or writable by users or the service role", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => tx.query("select app.environment()")),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asService(pg, (tx) => tx.query("insert into app.deployment values ('development')")),
    ).rejects.toThrow(/permission denied/);
  });
});
