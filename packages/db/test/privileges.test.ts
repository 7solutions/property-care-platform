import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimsFor, customers, people, seed, tenantA } from "./fixtures";
import { asOwner, asService, asUser, createTestDb, rows, type SupabaseDefaults } from "./harness";

// Table privileges must not depend on which default privileges a Supabase project has
// (older projects grant everything on new tables, newer ones almost nothing).

const tables = [
  "tenant",
  "profiles",
  "customer",
  "customer_member",
  "audit_log",
  "property",
  "property_access",
  "room",
  "asset",
  "inspection",
  "inspection_room",
  "photo",
  "inspection_addendum",
  "area",
  "package",
  "contract",
  "service_catalog_item",
  "service_price",
  "checklist_template",
  "work_order",
  "meter",
  "meter_reading",
  "checklist_answer",
  "quote",
  "quote_line",
  "approval",
  "approval_evidence",
  "api_idempotency",
  "job_run",
  "password_change_attempt",
  "push_device",
  "push_message",
  "push_ticket",
] as const;

/** Published reports for owners and members (migration 0016): logged-in users only, read-only. */
const ownerViews = [
  "owner_report",
  "owner_report_answer",
  "owner_report_photo",
  "owner_report_meter_reading",
  "owner_quote",
  "owner_quote_line",
  "owner_approval",
  "owner_approval_evidence",
] as const;

/** The report steps (migration 0016): logged-in users only; each checks the caller itself. */
const reportFunctions = [
  "start_work_order(uuid, uuid, numeric, numeric)",
  "save_checklist_answers(uuid, jsonb)",
  "save_meter_readings(uuid, jsonb)",
  "submit_work_order(uuid, integer)",
  "save_report_note(uuid, text)",
  "publish_work_order_report(uuid, text)",
  "reopen_work_order(uuid, text)",
  "set_auto_publish_clean_reports(boolean)",
] as const;

// Quotes (0025): the office steps and the owners' decision; each checks the caller itself.
const quoteFunctions = [
  "create_quote(uuid, text, date, uuid, uuid)",
  "update_quote(uuid, text, date)",
  "save_quote_line(uuid, jsonb)",
  "remove_quote_line(uuid)",
  "send_quote(uuid)",
  "withdraw_quote(uuid, text)",
  "record_quote_decision(uuid, public.approval_decision, public.approval_channel, uuid, text, public.written_source, timestamptz)",
  "add_quote_evidence(uuid, uuid, text, text, integer)",
  "remove_quote_evidence(uuid)",
  "set_work_order_actual_cost(uuid, integer)",
  "decide_quote(uuid, public.approval_decision, text, text)",
] as const;
// Internal helpers of the quote steps and the money rules: nobody calls them directly.
const quoteHelpers = [
  "app.round_money(numeric)",
  "app.convert_cents(integer, public.currency, public.currency)",
  "app.reapproval_needed(integer, integer, text, integer)",
  "app.quote_contract(uuid, uuid)",
  "app.latest_approved_quote(uuid)",
  "app.work_order_reapproval_pending(uuid)",
  "app.office_quote(uuid)",
  "app.apply_quote_decision(public.quote, public.approval_decision, public.approval_channel, uuid, text, text, public.written_source, timestamptz)",
] as const;

// Staff management (0019, 0022): admins call these with their own token; never anon or the
// service role.
const staffFunctions = [
  "staff_list()",
  "staff_email_in_use(text)",
  "create_staff_profile(uuid, text, text, public.staff_role)",
  "change_staff_role(uuid, public.staff_role)",
  "remove_staff(uuid)",
  "staff_needing_password()",
  "request_password_link(uuid)",
  "authorize_mfa_reset(uuid)",
] as const;
// Internal helpers of the staff functions: nobody calls them directly.
const staffHelpers = [
  "app.require_staff_admin()",
  "app.technician_open_orders(uuid)",
  "app.staff_access_ready(uuid)",
  "app.needs_password(uuid)",
  "app.password_set(uuid)",
] as const;

// Field app (0027): technicians read access details only through work_order_access (audited).
// Field app PR 2 (0028): the photo's answer by item and room, and each meter's last readings.
const fieldFunctions = [
  "work_order_access(uuid)",
  "work_order_has_access_details(uuid)",
  "work_order_photo_answer(uuid, uuid, uuid)",
  "work_order_meter_history(uuid)",
  // Field app PR 3a (0031): the Idempotency-Key store, removing a photo, cancelled orders.
  "idempotent_response(text)",
  "save_idempotent_response(text, text, text, text, integer, jsonb)",
  "remove_work_order_photo(uuid, uuid)",
  "field_cancelled_orders(uuid[])",
] as const;
// Scheduled jobs (0033): the office's list of visits after a contract's end; the jobs run only as
// the database owner (pg_cron); the Storage cleanup's steps only for the service role (the Edge
// Function).
const jobUserFunctions = ["visits_after_contract_end()"] as const;
// Technician profile (0034): the own profile for every logged-in user (the function checks the
// caller); password change attempts for the service role (the API) only.
const profileUserFunctions = ["update_my_profile(jsonb)"] as const;
const profileServiceFunctions = [
  "password_change_allowed(uuid)",
  "record_password_change(uuid, boolean)",
] as const;
const profileOwnerFunctions = ["app.audit_profile_contact()"] as const;
// Push (0035): devices registered by the signed-in user; the sender's steps and the removal by
// the device's secret for the service role (Edge Function, API); the outbox only by triggers.
const pushUserFunctions = ["register_push_device(text, text, text, text)"] as const;
const pushServiceFunctions = [
  "push_claim(integer, timestamptz)",
  "push_record(jsonb, timestamptz)",
  "push_receipts_due(integer, timestamptz)",
  "push_receipts_record(jsonb)",
  "unregister_push_device(text, text)",
] as const;
const pushOwnerFunctions = [
  "app.queue_push(uuid, uuid, uuid, public.push_kind, timestamptz, timestamptz)",
  "app.work_order_push()",
  "app.request_push_send(text)",
] as const;
// Map (0036): the office location, set by admins and read by staff (the functions check).
const mapUserFunctions = ["set_office_location(numeric, numeric)", "office_location()"] as const;
const jobOwnerFunctions = [
  "app.run_job(public.job_name, timestamptz, uuid)",
  "app.job_begin(public.job_name, uuid, text)",
  "app.job_finish(uuid, jsonb, text)",
  "app.job_failed(public.job_name, uuid, text, text)",
  "app.job_monthly_visits(uuid, timestamptz)",
  "app.job_idempotency_expiry(uuid, timestamptz)",
  "app.job_quote_reminders(uuid, timestamptz)",
  "app.job_contract_end(uuid)",
  "app.request_storage_cleanup()",
  "app.environment()",
  "app.cancel_visits_after_contract_end()",
  "app.work_order_suggestion_rules()",
] as const;
const jobServiceFunctions = [
  "storage_cleanup_begin()",
  "storage_cleanup_candidates(uuid, integer, interval, interval)",
  "storage_cleanup_finish(uuid, text[], jsonb, text)",
] as const;
const fieldHelpers = [
  "app.open_assigned_order(uuid)",
  "app.order_access_row(public.work_order)",
  "app.require_idempotency_user()",
] as const;

describe.each<SupabaseDefaults>(["permissive", "restrictive"])(
  "with %s Supabase defaults",
  (defaults) => {
    let pg: PGlite;

    beforeAll(async () => {
      pg = await createTestDb(defaults);
      await seed(pg);
    }, 120_000);

    afterAll(async () => {
      await pg?.close();
    });

    describe("service role (trusted server code)", () => {
      it("reads every table", async () => {
        const counts = await asService(pg, async (tx) => {
          const result: Record<string, number> = {};
          for (const table of tables) {
            result[table] = (await rows(tx, `select 1 from ${table}`)).length;
          }
          return result;
        });
        expect(counts.profiles).toBeGreaterThan(0);
        expect(counts.customer).toBeGreaterThan(0);
      });

      it("writes profiles, customers and memberships", async () => {
        const done = await asService(pg, async (tx) => {
          await tx.query("update profiles set full_name = 'Changed' where id = $1", [
            people.owner1.id,
          ]);
          const customer = await rows<{ id: string }>(
            tx,
            "insert into customer (tenant_id, name) values ($1, 'New') returning id",
            [tenantA],
          );
          await tx.query(
            "insert into customer_member (tenant_id, customer_id, profile_id, role, can_approve) values ($1, $2, $3, 'owner', true)",
            [tenantA, customer[0]!.id, people.owner2.id],
          );
          await tx.query("update customer set name = 'Renamed' where id = $1", [customers.c2.id]);
          return true;
        });
        expect(done).toBe(true);
      });

      it("cannot truncate any table (TRUNCATE skips row triggers: audit, last admin)", async () => {
        for (const table of tables) {
          await expect(
            asService(pg, (tx) => tx.query(`truncate ${table} cascade`)),
          ).rejects.toThrow(/permission denied|cannot be changed/);
        }
      });

      it("writes properties and everything below them (server code, e.g. photo uploads)", async () => {
        const done = await asService(pg, async (tx) => {
          const [property] = await rows<{ id: string }>(
            tx,
            "insert into property (tenant_id, customer_id, name, street, city) values ($1, $2, 'P', 'S', 'C') returning id",
            [tenantA, customers.c1.id],
          );
          const p = property!.id;
          await tx.query(
            "insert into property_access (tenant_id, property_id, door_code) values ($1, $2, '1')",
            [tenantA, p],
          );
          const [room] = await rows<{ id: string }>(
            tx,
            "insert into room (tenant_id, property_id, name) values ($1, $2, 'R') returning id",
            [tenantA, p],
          );
          await tx.query(
            "insert into asset (tenant_id, property_id, type) values ($1, $2, 'boiler')",
            [tenantA, p],
          );
          const [inspection] = await rows<{ id: string }>(
            tx,
            "insert into inspection (tenant_id, property_id) values ($1, $2) returning id",
            [tenantA, p],
          );
          await tx.query(
            "insert into photo (tenant_id, property_id, inspection_id, room_id, storage_path, content_type, size_bytes) values ($1, $2, $3, $4, 'p.jpg', 'image/jpeg', 1)",
            [tenantA, p, inspection!.id, room!.id],
          );
          await tx.query("delete from photo where storage_path = 'p.jpg'");
          return true;
        });
        expect(done).toBe(true);
      });

      it("writes areas, packages, the price list and contracts", async () => {
        const done = await asService(pg, async (tx) => {
          const [area] = await rows<{ id: string }>(
            tx,
            "insert into area (tenant_id, name) values ($1, 'Service area') returning id",
            [tenantA],
          );
          const [pkg] = await rows<{ id: string }>(
            tx,
            "insert into package (tenant_id, name, visits_per_month, price_cents, currency) values ($1, 'Service package', 1, 1000, 'EUR') returning id",
            [tenantA],
          );
          const [item] = await rows<{ id: string }>(
            tx,
            "insert into service_catalog_item (tenant_id, name, unit) values ($1, 'Service item', 'hour') returning id",
            [tenantA],
          );
          await tx.query(
            "insert into service_price (tenant_id, item_id, area_id, price_cents, currency) values ($1, $2, $3, 500, 'EUR')",
            [tenantA, item!.id, area!.id],
          );
          const [property] = await rows<{ id: string }>(
            tx,
            "insert into property (tenant_id, customer_id, name, street, city, area_id) values ($1, $2, 'P', 'S', 'C', $3) returning id",
            [tenantA, customers.c1.id, area!.id],
          );
          await tx.query(
            "insert into contract (tenant_id, customer_id, property_id, package_id, start_date) values ($1, $2, $3, $4, '2027-01-01')",
            [tenantA, customers.c1.id, property!.id, pkg!.id],
          );
          await tx.query("update package set price_cents = 1100 where id = $1", [pkg!.id]);
          return true;
        });
        expect(done).toBe(true);
      });

      it("writes checklist templates and work orders, and generates visits (the monthly job)", async () => {
        const done = await asService(pg, async (tx) => {
          const [property] = await rows<{ id: string }>(
            tx,
            "insert into property (tenant_id, customer_id, name, street, city) values ($1, $2, 'P', 'S', 'C') returning id",
            [tenantA, customers.c1.id],
          );
          const [template] = await rows<{ id: string }>(
            tx,
            "insert into checklist_template (tenant_id, name, work_order_type) values ($1, 'Service template', 'intervention') returning id",
            [tenantA],
          );
          const [order] = await rows<{ id: string }>(
            tx,
            "insert into work_order (tenant_id, property_id, type, checklist_template_id) values ($1, $2, 'intervention', $3) returning id",
            [tenantA, property!.id, template!.id],
          );
          await tx.query("update work_order set technician_id = $2 where id = $1", [
            order!.id,
            people.technicianA.id,
          ]);
          await tx.query("select public.generate_monthly_visits('2030-01-01')");
          return true;
        });
        expect(done).toBe(true);
      });

      it("cannot write audit rows directly", async () => {
        await expect(
          asService(pg, (tx) =>
            tx.query(
              "insert into audit_log (tenant_id, object_type, object_id, action) values ($1, 'x', $1, 'insert')",
              [tenantA],
            ),
          ),
        ).rejects.toThrow(/permission denied/);
      });
    });

    describe("logged-in users and anonymous visitors", () => {
      it("cannot truncate any table", async () => {
        for (const table of tables) {
          await expect(
            asUser(pg, claimsFor("adminA"), (tx) => tx.query(`truncate ${table} cascade`)),
          ).rejects.toThrow(/permission denied/);
          await expect(
            asOwner(pg, async (tx) => {
              await tx.exec("set local role anon");
              return tx.query(`truncate ${table} cascade`);
            }),
          ).rejects.toThrow(/permission denied/);
        }
      });

      it("owner report views: logged-in users read them, nobody writes them, others cannot read", async () => {
        const privileges = await asOwner(pg, async (tx) => {
          const result: Record<string, unknown> = {};
          for (const view of ownerViews) {
            result[view] = (
              await rows<{ grantee: string; privilege_type: string }>(
                tx,
                "select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = $1 and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') order by grantee, privilege_type",
                [view],
              )
            ).map((g) => `${g.grantee}:${g.privilege_type}`);
          }
          return result;
        });
        for (const view of ownerViews) {
          expect(privileges[view], view).toEqual(["authenticated:SELECT"]);
        }
      });

      it("only logged-in users may call the report steps and the staff functions", async () => {
        const callers = await asOwner(pg, async (tx) => {
          const result: Record<string, string[]> = {};
          for (const fn of [
            ...reportFunctions,
            ...staffFunctions,
            ...staffHelpers,
            ...quoteFunctions,
            ...quoteHelpers,
            ...fieldFunctions,
            ...fieldHelpers,
            ...jobUserFunctions,
            ...jobOwnerFunctions,
            ...jobServiceFunctions,
            ...profileUserFunctions,
            ...profileServiceFunctions,
            ...profileOwnerFunctions,
            ...pushUserFunctions,
            ...pushServiceFunctions,
            ...pushOwnerFunctions,
            ...mapUserFunctions,
          ]) {
            const can: string[] = [];
            for (const role of ["anon", "authenticated", "service_role", "public"]) {
              const [row] = await rows<{ ok: boolean }>(
                tx,
                `select has_function_privilege(${role === "public" ? "'public'" : `'${role}'`}, '${fn.startsWith("app.") ? fn : `public.${fn}`}', 'execute') as ok`,
              );
              if (row!.ok) can.push(role);
            }
            result[fn] = can;
          }
          return result;
        });
        for (const fn of [
          ...reportFunctions,
          ...staffFunctions,
          ...quoteFunctions,
          ...fieldFunctions,
        ]) {
          expect(callers[fn], fn).toEqual(["authenticated"]);
        }
        for (const fn of [
          ...staffHelpers,
          ...quoteHelpers,
          ...fieldHelpers,
          ...jobOwnerFunctions,
          ...profileOwnerFunctions,
          ...pushOwnerFunctions,
        ]) {
          expect(callers[fn], fn).toEqual([]);
        }
        for (const fn of [
          ...jobUserFunctions,
          ...profileUserFunctions,
          ...pushUserFunctions,
          ...mapUserFunctions,
        ]) {
          expect(callers[fn], fn).toEqual(["authenticated"]);
        }
        for (const fn of [
          ...jobServiceFunctions,
          ...profileServiceFunctions,
          ...pushServiceFunctions,
        ]) {
          expect(callers[fn], fn).toEqual(["service_role"]);
        }
      });

      it("anonymous visitors read nothing", async () => {
        for (const table of tables) {
          await expect(
            asOwner(pg, async (tx) => {
              await tx.exec("set local role anon");
              return tx.query(`select 1 from ${table}`);
            }),
          ).rejects.toThrow(/permission denied/);
        }
      });

      it("the grants the policies rely on are in place", async () => {
        expect(
          await asUser(
            pg,
            claimsFor("adminA"),
            async (tx) => (await rows(tx, "select id from customer")).length,
          ),
        ).toBe(2);
        expect(
          await asUser(
            pg,
            claimsFor("owner1"),
            async (tx) => (await rows(tx, "select id from customer")).length,
          ),
        ).toBe(1);
        const renamed = await asUser(pg, claimsFor("owner1"), async (tx) => {
          await tx.query('select public.update_my_profile(\'{"full_name":"Me"}\')');
          return (await rows<{ full_name: string }>(tx, "select full_name from profiles"))[0]
            ?.full_name;
        });
        expect(renamed).toBe("Me");
      });
    });
  },
);

// Since migration 0019 app.tenant_id() and app.staff_role() read the caller's profile. Policies
// must call them as (select app.…()) so Postgres evaluates them once per query (an InitPlan)
// instead of once per row (migration 0020).
describe("RLS helpers are evaluated once per query", () => {
  const helpers = /app\.(tenant_id|staff_role|technician_access_enabled)\(\)/g;
  let pg: PGlite;

  beforeAll(async () => {
    pg = await createTestDb();
    await seed(pg);
  }, 120_000);

  afterAll(async () => {
    await pg?.close();
  });

  it("every policy calls the helpers inside a sub-select", async () => {
    const policies = await asOwner(pg, (tx) =>
      rows<{ name: string; expression: string }>(
        tx,
        `select schemaname || '.' || tablename || ' ' || policyname as name,
                coalesce(qual, '') || ' ' || coalesce(with_check, '') as expression
           from pg_policies where schemaname = 'public'`,
      ),
    );
    const usingHelpers = policies.filter((p) => p.expression.match(helpers));
    expect(usingHelpers.length).toBeGreaterThan(50);
    const bare = usingHelpers
      .filter((p) => p.expression.replace(/\(\s*SELECT app\.\w+\(\) AS \w+\)/gi, "").match(helpers))
      .map((p) => p.name);
    expect(bare).toEqual([]);
  });

  it("the helpers are STABLE", async () => {
    const volatility = await asOwner(pg, (tx) =>
      rows<{ name: string; provolatile: string }>(
        tx,
        `select p.proname as name, p.provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'app' and p.proname in ('tenant_id', 'staff_role', 'technician_access_enabled')
          order by 1`,
      ),
    );
    expect(volatility).toEqual([
      { name: "staff_role", provolatile: "s" },
      { name: "technician_access_enabled", provolatile: "s" },
      { name: "tenant_id", provolatile: "s" },
    ]);
  });

  it("a work order list as an admin evaluates them in InitPlans, not per row", async () => {
    const plan = await asUser(pg, claimsFor("adminA"), async (tx) =>
      (
        await rows<{ "QUERY PLAN": string }>(
          tx,
          "explain (costs off) select id from work_order where deleted_at is null order by created_at desc limit 25",
        )
      )
        .map((row) => row["QUERY PLAN"])
        .join("\n"),
    );
    expect(plan).toMatch(/InitPlan/);
    expect(plan).not.toMatch(/Filter:[^\n]*[^$\w]app\.(tenant_id|staff_role)\(\)/);
  });
});
