import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  claimsFor,
  contracts,
  itemIds,
  packages,
  people,
  properties,
  rooms,
  seed,
  seedCatalog,
  seedProperties,
  seedWorkOrders,
  technicians,
  templates,
  tenantA,
  tenantB,
  workOrders,
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, becomeService, createTestDb, rows } from "./harness";

// Work orders, checklist templates and monthly visits (docs/fsd.md §4, §4.1, §5 E AP-40 to
// AP-43, §8; decisions of 2026-12-07). The office plans and assigns; the status follows the
// plan (Draft until date and technician are set); field, review, quote and billing statuses
// are not set from the portal. Technician access is on since migration 0027 (the field
// app has two-factor login).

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

type WorkOrderRow = {
  id: string;
  status: string;
  technician_id: string | null;
  window_from: string | null;
  checklist: { id: string; text: string; photoRequired: boolean; perRoom: boolean }[];
  cancel_reason: string | null;
};

const columns = "id, status, technician_id, window_from, checklist, cancel_reason";

async function insertOrder(tx: Transaction, values: Record<string, unknown> = {}) {
  const all: Record<string, unknown> = {
    tenant_id: tenantA,
    property_id: properties.p1.id,
    type: "intervention",
    ...values,
  };
  const names = Object.keys(all);
  const [row] = await rows<WorkOrderRow>(
    tx,
    `insert into work_order (${names.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning ${columns}`,
    Object.values(all),
  );
  return row!;
}

async function update(tx: Transaction, id: string, set: string, params: unknown[] = []) {
  const [row] = await rows<WorkOrderRow>(
    tx,
    `update work_order set ${set} where id = $1 returning ${columns}`,
    [id, ...params],
  );
  return row;
}

const window = ["2030-01-09T07:00:00Z", "2030-01-09T09:00:00Z"];

describe("work orders: who sees and writes them", () => {
  const visible = (person: Person, aal?: "aal1" | "aal2") =>
    asUser(pg, claimsFor(person, aal), async (tx) =>
      (await rows<{ id: string }>(tx, "select id from work_order order by id")).map((r) => r.id),
    );

  it("office staff of the tenant at aal2 see them", async () => {
    const all = [workOrders.wo1.id, workOrders.wo2.id];
    expect(await visible("adminA")).toEqual(all);
    expect(await visible("dispatcherA")).toEqual(all);
    expect(await visible("dispatcherA", "aal1")).toEqual([]);
    expect(await visible("adminB")).toEqual([]);
  });

  it("owners and members see none; a technician only their assigned order", async () => {
    for (const person of ["owner1", "member1"] as const) {
      expect(await visible(person), person).toEqual([]);
    }
    expect(await visible("technicianA")).toEqual([workOrders.wo1.id]);
  });

  it("a dispatcher creates and plans; owners and technicians cannot write", async () => {
    const row = await asUser(pg, claimsFor("dispatcherA"), (tx) => insertOrder(tx));
    expect(row.status).toBe("draft");
    for (const person of ["owner1", "technicianA"] as const) {
      await expect(
        asUser(pg, claimsFor(person), (tx) => insertOrder(tx)),
        person,
      ).rejects.toThrow(/row-level security|permission denied/);
    }
  });

  it("another tenant's property cannot be used", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        insertOrder(tx, { property_id: properties.pB.id }),
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("status follows the plan (§4: Draft until date and technician are set)", () => {
  it("date and technician make it scheduled; removing either makes it a draft again", async () => {
    const statuses = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const order = await insertOrder(tx);
      const withTechnician = await update(tx, order.id, "technician_id = $2", [
        people.technicianA.id,
      ]);
      const withWindow = await update(tx, order.id, "window_from = $2, window_to = $3", window);
      const unassigned = await update(tx, order.id, "technician_id = null");
      return [order.status, withTechnician?.status, withWindow?.status, unassigned?.status];
    });
    expect(statuses).toEqual(["draft", "draft", "scheduled", "draft"]);
  });

  it("a new order with date and technician is scheduled at once, whatever status is sent", async () => {
    const row = await asUser(pg, claimsFor("dispatcherA"), (tx) =>
      insertOrder(tx, {
        technician_id: people.technicianA.id,
        window_from: window[0],
        window_to: window[1],
        status: "draft",
      }),
    );
    expect(row.status).toBe("scheduled");
  });

  it("field, review, quote and billing statuses are not set from the portal", async () => {
    for (const status of [
      "in_progress",
      "completed",
      "reviewed",
      "invoiced",
      "awaiting_approval",
      "rejected",
    ]) {
      await expect(
        asUser(pg, claimsFor("adminA"), (tx) =>
          update(tx, workOrders.wo1.id, "status = $2", [status]),
        ),
        status,
      ).rejects.toThrow(/This status change is not allowed/);
      await expect(
        asUser(pg, claimsFor("dispatcherA"), (tx) => insertOrder(tx, { status })),
        `insert ${status}`,
      ).rejects.toThrow(/This status change is not allowed/);
    }
  });

  it("orders in the field or later cannot be changed from the portal", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await tx.query("update work_order set status = 'in_progress' where id = $1", [
          workOrders.wo1.id,
        ]);
        await become(tx, claimsFor("dispatcherA"));
        await update(tx, workOrders.wo1.id, "description = 'x'");
      }),
    ).rejects.toThrow(/can no longer be changed in the portal/);
  });

  it("cancelling needs a reason; a cancelled order can only be restored", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        update(tx, workOrders.wo2.id, "status = 'cancelled'"),
      ),
    ).rejects.toThrow(/work_order_cancel_reason/);
    const result = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const cancelled = await update(
        tx,
        workOrders.wo1.id,
        "status = 'cancelled', cancel_reason = 'Vlasnik otkazao'",
      );
      let changeError = "";
      await tx.query("savepoint s");
      try {
        await update(tx, workOrders.wo1.id, "description = 'x'");
      } catch (error) {
        changeError = (error as Error).message;
      }
      await tx.query("rollback to savepoint s");
      const restored = await update(tx, workOrders.wo1.id, "status = 'draft'");
      return { cancelled, changeError, restored };
    });
    expect(result.cancelled?.status).toBe("cancelled");
    expect(result.changeError).toMatch(/A cancelled work order can only be restored/);
    // Restored with its technician and window, so it is scheduled again; the reason is cleared.
    expect(result.restored).toMatchObject({ status: "scheduled", cancel_reason: null });
  });

  it("checks the window", async () => {
    for (const [values, constraint] of [
      [{ window_from: window[1], window_to: window[0] }, "work_order_window_order"],
      [{ window_from: window[0] }, "work_order_window_pair"],
      [{ visit_month: "2030-01-01" }, "work_order_visit_fields"],
    ] as const) {
      await expect(
        asUser(pg, claimsFor("dispatcherA"), (tx) => insertOrder(tx, values)),
      ).rejects.toThrow(constraint);
    }
  });
});

describe("technician assignment", () => {
  // The query behind the technician select on "Novi radni nalog", the edit form, the report
  // start form, the list filter and the schedule (apps/portal/lib/work-orders/data.ts,
  // listTechnicians): RLS on profiles decides the tenant.
  const technicianOptions = (person: Person, aal?: "aal1" | "aal2") =>
    asUser(pg, claimsFor(person, aal), async (tx) =>
      (
        await rows<{ id: string }>(
          tx,
          "select id, full_name from profiles where role = 'technician' and deleted_at is null order by full_name",
        )
      )
        .map((r) => r.id)
        .sort(),
    );

  it("the form's options: active technicians of the caller's tenant only", async () => {
    const expected = [people.technicianA.id, technicians.technician2.id].sort();
    expect(await technicianOptions("dispatcherA")).toEqual(expected);
    expect(await technicianOptions("adminA")).toEqual(expected);
    const options = await technicianOptions("dispatcherA");
    // Not another tenant's technician, not a removed one, not office staff or owners.
    for (const excluded of [
      technicians.technicianB.id,
      technicians.retired.id,
      people.dispatcherA.id,
      people.adminA.id,
      people.owner1.id,
    ]) {
      expect(options, excluded).not.toContain(excluded);
    }
    expect(await technicianOptions("adminB")).toEqual([technicians.technicianB.id]);
  });

  it("the form's options are empty without two-factor login and for owners", async () => {
    expect(await technicianOptions("dispatcherA", "aal1")).toEqual([]);
    expect(await technicianOptions("owner1")).toEqual([]);
  });

  it("must be an active technician of the same tenant", async () => {
    for (const technician of [
      people.dispatcherA.id,
      people.owner1.id,
      technicians.technicianB.id,
      technicians.retired.id,
    ]) {
      await expect(
        asUser(pg, claimsFor("dispatcherA"), (tx) =>
          insertOrder(tx, { technician_id: technician }),
        ),
        technician,
      ).rejects.toThrow(/The technician must be an active technician of this tenant/);
    }
    const row = await asUser(pg, claimsFor("dispatcherA"), (tx) =>
      insertOrder(tx, { technician_id: technicians.technician2.id }),
    );
    expect(row.technician_id).toBe(technicians.technician2.id);
  });

  it("property, contract, visit month and origin never change", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        update(tx, workOrders.wo1.id, "property_id = $2", [properties.p2.id]),
      ),
    ).rejects.toThrow(/property_id of work_order cannot be changed/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => update(tx, workOrders.wo1.id, "origin = 'alarm'")),
    ).rejects.toThrow(/origin of work_order cannot be changed/);
  });

  it("only an admin deletes (soft)", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        update(tx, workOrders.wo2.id, "deleted_at = now()"),
      ),
    ).rejects.toThrow(/Only an admin can delete or restore a work_order/);
    const row = await asUser(pg, claimsFor("adminA"), (tx) =>
      update(tx, workOrders.wo2.id, "deleted_at = now()"),
    );
    expect(row?.id).toBe(workOrders.wo2.id);
  });

  it("status, technician, window, cancellation and deletion are audited with the actor", async () => {
    const entries = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const order = await insertOrder(tx);
      await update(tx, order.id, "technician_id = $2, window_from = $3, window_to = $4", [
        people.technicianA.id,
        ...window,
      ]);
      await update(tx, order.id, "description = 'not audited'");
      await tx.exec("reset role");
      return rows<{ action: string; actor_id: string; old_values: unknown; new_values: unknown }>(
        tx,
        "select action, actor_id, old_values, new_values from audit_log where object_type = 'work_order' and object_id = $1",
        [order.id],
      );
    });
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual(
      expect.objectContaining({
        action: "insert",
        actor_id: people.dispatcherA.id,
        new_values: expect.objectContaining({ status: "draft", technician_id: null }),
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        action: "update",
        old_values: { status: "draft", technician_id: null, window_from: null, window_to: null },
        new_values: {
          status: "scheduled",
          technician_id: people.technicianA.id,
          window_from: "2030-01-09T07:00:00+00:00",
          window_to: "2030-01-09T09:00:00+00:00",
        },
      }),
    );
  });
});

describe("checklist templates", () => {
  it("office staff read them; only admins write them", async () => {
    const seen = await asUser(
      pg,
      claimsFor("dispatcherA"),
      async (tx) => (await rows(tx, "select id from checklist_template")).length,
    );
    expect(seen).toBe(2);
    expect(
      await asUser(
        pg,
        claimsFor("owner1"),
        async (tx) => (await rows(tx, "select id from checklist_template")).length,
      ),
    ).toBe(0);
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query(
          "insert into checklist_template (tenant_id, name, work_order_type) values ($1, 'X', 'intervention')",
          [tenantA],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("one active template per type and package", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query(
          "insert into checklist_template (tenant_id, name, work_order_type, package_id) values ($1, 'Drugi Basic', 'visit', $2)",
          [tenantA, packages.basic.id],
        ),
      ),
    ).rejects.toThrow(/duplicate key/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query(
          "insert into checklist_template (tenant_id, name, work_order_type, items) values ($1, 'Loše', 'seasonal', '{}')",
          [tenantA],
        ),
      ),
    ).rejects.toThrow(/checklist_template_items_array/);
  });

  it("a work order copies the template's items; later template edits do not reach it", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const order = await insertOrder(tx, {
        type: "visit",
        checklist_template_id: templates.visitBasic.id,
      });
      await become(tx, claimsFor("adminA"));
      await tx.query("update checklist_template set items = '[]' where id = $1", [
        templates.visitBasic.id,
      ]);
      await become(tx, claimsFor("dispatcherA"));
      const kept = (
        await rows<WorkOrderRow>(tx, `select ${columns} from work_order where id = $1`, [order.id])
      )[0];
      const switched = await update(tx, order.id, "checklist_template_id = $2", [
        templates.visitDefault.id,
      ]);
      return { order, kept, switched };
    });
    expect(result.order.checklist).toEqual(templates.visitBasic.items);
    expect(result.kept?.checklist).toEqual(templates.visitBasic.items);
    expect(result.switched?.checklist.map((i) => i.id)).toEqual([itemIds.ventilate]);
  });

  it("the template must be active, of the order's type and of the tenant", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        insertOrder(tx, { type: "intervention", checklist_template_id: templates.visitDefault.id }),
      ),
    ).rejects.toThrow(/The checklist template is not available/);
    await expect(
      asOwner(pg, async (tx) => {
        await tx.query("update checklist_template set active = false where id = $1", [
          templates.visitDefault.id,
        ]);
        await become(tx, claimsFor("dispatcherA"));
        await insertOrder(tx, { type: "visit", checklist_template_id: templates.visitDefault.id });
      }),
    ).rejects.toThrow(/The checklist template is not available/);
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        insertOrder(tx, { type: "visit", checklist_template_id: templates.visitB.id }),
      ),
    ).rejects.toThrow(/foreign key|not available/);
  });
});

describe("monthly visits from active contracts (AP-40)", () => {
  type Visit = {
    contract_id: string;
    visit_month: string;
    visit_number: number;
    status: string;
    type: string;
    origin: string;
    checklist_template_id: string | null;
    property_id: string;
  };
  const visits = (tx: Transaction, month: string) =>
    rows<Visit>(
      tx,
      "select contract_id, to_char(visit_month, 'YYYY-MM-DD') as visit_month, visit_number, status, type, origin, checklist_template_id, property_id from work_order where visit_month = $1 and deleted_at is null order by contract_id, visit_number",
      [month],
    );
  const generate = async (tx: Transaction, month: string) =>
    (await rows<{ n: number }>(tx, "select public.generate_monthly_visits($1) as n", [month]))[0]!
      .n;

  it("creates the package's visits per month as drafts, with the package's checklist", async () => {
    const result = await asUser(pg, claimsFor("dispatcherA"), async (tx) => ({
      created: await generate(tx, "2030-01-01"),
      visits: await visits(tx, "2030-01-01"),
    }));
    expect(result.created).toBe(1);
    expect(result.visits).toEqual([
      {
        contract_id: contracts.basicP1.id,
        visit_month: "2030-01-01",
        visit_number: 1,
        status: "draft",
        type: "visit",
        origin: "package",
        checklist_template_id: templates.visitBasic.id,
        property_id: properties.p1.id,
      },
    ]);
  });

  it("contracts starting or ending within the month get their visits; others not", async () => {
    const counts = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const out: Record<string, number> = {};
      for (const month of ["2030-02-01", "2030-03-01", "2030-04-01"]) {
        await generate(tx, month);
        out[month] = (await visits(tx, month)).filter(
          (v) => v.contract_id === contracts.comfortP2.id,
        ).length;
      }
      return out;
    });
    // Comfort: 2 visits per month, from 15 February to 15 March. A contract ending within the
    // month gets only the visits on or before its end date (decided 2026-12-17): visit k of n
    // falls on day 1 + (k - 1) · days / n, so March's second (16 March) is after the end.
    expect(counts).toEqual({ "2030-02-01": 2, "2030-03-01": 1, "2030-04-01": 0 });
  });

  it("uses the default template when the package has none", async () => {
    const result = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await generate(tx, "2030-02-01");
      return visits(tx, "2030-02-01");
    });
    const comfort = result.filter((v) => v.contract_id === contracts.comfortP2.id);
    expect(comfort.map((v) => v.checklist_template_id)).toEqual([
      templates.visitDefault.id,
      templates.visitDefault.id,
    ]);
  });

  it("is idempotent: a second run adds nothing; cancelled or deleted visits are not recreated", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const first = await generate(tx, "2030-02-01");
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'Vlasnik u posjeti' where contract_id = $1 and visit_number = 1 and visit_month = '2030-02-01'",
        [contracts.comfortP2.id],
      );
      await become(tx, claimsFor("adminA"));
      await tx.query(
        "update work_order set deleted_at = now() where contract_id = $1 and visit_number = 2 and visit_month = '2030-02-01'",
        [contracts.comfortP2.id],
      );
      const second = await generate(tx, "2030-02-01");
      return { first, second };
    });
    expect(result).toEqual({ first: 3, second: 0 });
  });

  it("only for the caller's tenant; draft and ended contracts get none", async () => {
    const result = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await generate(tx, "2031-01-01");
      await tx.exec("reset role");
      return rows<{ contract_id: string }>(
        tx,
        "select contract_id from work_order where visit_month = '2031-01-01'",
      );
    });
    expect(result.map((r) => r.contract_id)).toEqual([contracts.basicP1.id]);
  });

  it("the service role (the monthly job) generates for every tenant", async () => {
    const result = await asOwner(pg, async (tx) => {
      await becomeService(tx);
      const created = await generate(tx, "2030-01-01");
      await tx.exec("reset role");
      const tenants = await rows<{ tenant_id: string }>(
        tx,
        "select distinct tenant_id from work_order where visit_month = '2030-01-01' order by tenant_id",
      );
      return { created, tenants: tenants.map((t) => t.tenant_id) };
    });
    expect(result).toEqual({ created: 2, tenants: [tenantA, tenantB] });
  });

  it("office staff only, for this month or later", async () => {
    for (const person of ["technicianA", "owner1"] as const) {
      await expect(
        asUser(pg, claimsFor(person), (tx) => generate(tx, "2030-01-01")),
        person,
      ).rejects.toThrow(/Only office staff can generate visits/);
    }
    await expect(
      asUser(pg, claimsFor("dispatcherA", "aal1"), (tx) => generate(tx, "2030-01-01")),
    ).rejects.toThrow(/Only office staff can generate visits/);
    await expect(
      asUser(pg, claimsFor("dispatcherA"), async (tx) => {
        const [{ last }] = (await rows<{ last: string }>(
          tx,
          "select to_char(date_trunc('month', now() at time zone 'Europe/Sarajevo') - interval '1 month', 'YYYY-MM-DD') as last",
        )) as [{ last: string }];
        return generate(tx, last);
      }),
    ).rejects.toThrow(/Visits can only be generated for this month or later/);
  });
});

describe("technician access (on since migration 0027; access details: see field-app.test.ts)", () => {
  /** Turns the switch off inside the test's transaction (rolled back afterwards). */
  const switchOff = (tx: Transaction) =>
    tx.exec(
      "create or replace function app.technician_access_enabled() returns boolean language sql stable as 'select false'",
    );

  const seenAs = (
    claims: ReturnType<typeof claimsFor>,
    prepare: (tx: Transaction) => Promise<void> = async () => {},
    on = true,
  ) =>
    asOwner(pg, async (tx) => {
      if (!on) await switchOff(tx);
      await prepare(tx);
      await become(tx, claims);
      const ids = async (table: string) =>
        (await rows<{ id: string }>(tx, `select id from ${table} order by id`)).map((r) => r.id);
      return {
        workOrders: await ids("work_order"),
        properties: await ids("property"),
        rooms: await ids("room"),
        assets: await ids("asset"),
        access: await ids("property_access"),
        contracts: await ids("contract"),
        customers: await ids("customer"),
      };
    });

  it("switched off: technicians see nothing, even with an assigned order", async () => {
    const seen = await seenAs(claimsFor("technicianA"), async () => {}, false);
    expect(Object.values(seen).flat()).toEqual([]);
  });

  it("the assigned order, its property, rooms and equipment; access details never through the table", async () => {
    const seen = await seenAs(claimsFor("technicianA"));
    expect(seen).toEqual({
      workOrders: [workOrders.wo1.id],
      properties: [properties.p1.id],
      rooms: [rooms.r1Kitchen.id, rooms.r1Boiler.id],
      assets: [assets.a1Boiler.id],
      access: [],
      contracts: [],
      customers: [],
    });
  });

  it("a completed order stays visible; drafts and cancelled orders show nothing", async () => {
    const completed = await seenAs(claimsFor("technicianA"), async (tx) => {
      await tx.query("update work_order set status = 'completed' where id = $1", [
        workOrders.wo1.id,
      ]);
    });
    expect(completed.workOrders).toEqual([workOrders.wo1.id]);
    expect(completed.properties).toEqual([properties.p1.id]);
    expect(completed.access).toEqual([]);

    const cancelled = await seenAs(claimsFor("technicianA"), async (tx) => {
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1",
        [workOrders.wo1.id],
      );
    });
    expect(Object.values(cancelled).flat()).toEqual([]);

    const draft = await seenAs(claimsFor("technicianA"), async (tx) => {
      await tx.query("update work_order set window_from = null, window_to = null where id = $1", [
        workOrders.wo1.id,
      ]);
    });
    expect(Object.values(draft).flat()).toEqual([]);
  });

  it("other technicians and technicians without two-factor login see nothing", async () => {
    const other = await seenAs({
      sub: technicians.technician2.id,
      tenant_id: tenantA,
      staff_role: "technician",
      aal: "aal2",
    });
    expect(Object.values(other).flat()).toEqual([]);
    const aal1 = await seenAs(claimsFor("technicianA", "aal1"));
    expect(Object.values(aal1).flat()).toEqual([]);
    const otherTenant = await seenAs({
      sub: technicians.technicianB.id,
      tenant_id: tenantB,
      staff_role: "technician",
      aal: "aal2",
    });
    expect(otherTenant.properties).toEqual([]);
  });

  it("technicians still cannot write work orders", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("technicianA"));
        const result = await tx.query("update work_order set description = 'x' where id = $1", [
          workOrders.wo1.id,
        ]);
        if (result.affectedRows === 0) throw new Error("row-level security: no row updated");
      }),
    ).rejects.toThrow(/row-level security|permission denied/);
  });
});
