import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  accessRows,
  claimsFor,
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
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, createTestDb, rows, type Claims } from "./harness";

// The field app (decided 2026-12-09): technician access is switched on (migration 0027), so a
// technician with two-factor login reads their assigned orders. Access details (key location,
// codes, neighbour) are no longer readable through the table: only public.work_order_access,
// for the technician of an open order (scheduled or in progress), and each read is audited.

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

const wo1 = workOrders.wo1.id;
const technician2: Claims = {
  sub: technicians.technician2.id,
  tenant_id: tenantA,
  staff_role: "technician",
  aal: "aal2",
};
const technicianB: Claims = {
  sub: technicians.technicianB.id,
  tenant_id: tenantB,
  staff_role: "technician",
  aal: "aal2",
};

type Access = {
  key_location: string | null;
  door_code: string | null;
  alarm_code: string | null;
  neighbour_name: string | null;
  neighbour_phone: string | null;
  notes: string | null;
};

type AuditRow = {
  actor_id: string | null;
  object_type: string;
  object_id: string;
  action: string;
  new_values: Record<string, unknown> | null;
};

const accessAudit = async (tx: Transaction) => {
  await tx.exec("reset role");
  return rows<AuditRow>(
    tx,
    "select actor_id, object_type, object_id, action::text as action, new_values from audit_log where action = 'read' order by created_at",
  );
};

/** Optionally change the order as the owner, then read its access details as `who`. */
const readAccess = (
  who: Claims,
  prepare: (tx: Transaction) => Promise<unknown> = async () => {},
  order = wo1,
) =>
  asOwner(pg, async (tx) => {
    await prepare(tx);
    await become(tx, who);
    let result: Access | string;
    // A savepoint, so the audit log can still be read after a refusal.
    await tx.exec("savepoint read_access");
    try {
      result = (await rows<Access>(tx, "select * from public.work_order_access($1)", [order]))[0]!;
    } catch (error) {
      result = (error as Error).message;
      await tx.exec("rollback to savepoint read_access");
    }
    return { result, audit: await accessAudit(tx) };
  });

const setStatus = (status: string) => (tx: Transaction) =>
  tx.query(
    status === "cancelled"
      ? "update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1"
      : `update work_order set status = '${status}' where id = $1`,
    [wo1],
  );

describe("technician access is on", () => {
  it("a technician with two-factor login sees their assigned order, its property and rooms", async () => {
    const seen = await asUser(pg, claimsFor("technicianA"), async (tx) => ({
      orders: (await rows<{ id: string }>(tx, "select id from work_order")).map((r) => r.id),
      properties: (await rows<{ id: string }>(tx, "select id from property")).map((r) => r.id),
    }));
    expect(seen).toEqual({ orders: [wo1], properties: [properties.p1.id] });
  });

  it("without two-factor login, or as another technician, nothing", async () => {
    for (const claims of [claimsFor("technicianA", "aal1"), technician2, technicianB]) {
      const seen = await asUser(pg, claims, async (tx) =>
        rows(tx, "select id from work_order union all select id from property"),
      );
      expect(seen, JSON.stringify(claims)).toEqual([]);
    }
  });

  it("the switch still gates every technician policy", async () => {
    const seen = await asOwner(pg, async (tx) => {
      await tx.exec(
        "create or replace function app.technician_access_enabled() returns boolean language sql stable as 'select false'",
      );
      await become(tx, claimsFor("technicianA"));
      return rows(tx, "select id from work_order union all select id from property");
    });
    expect(seen).toEqual([]);
  });
});

describe("access details: only through work_order_access, audited", () => {
  it("the technician of a scheduled order reads them; the read is audited with who and which order", async () => {
    const { result, audit } = await readAccess(claimsFor("technicianA"));
    expect(result).toMatchObject({ door_code: accessRows.p1Access.doorCode });
    expect(audit).toEqual([
      {
        actor_id: (claimsFor("technicianA") as Claims).sub,
        object_type: "property_access",
        object_id: accessRows.p1Access.id,
        action: "read",
        new_values: { work_order_id: wo1, property_id: properties.p1.id },
      },
    ]);
  });

  it("also while the order is in progress; every read is audited", async () => {
    const audit = await asOwner(pg, async (tx) => {
      await tx.query("update work_order set status = 'in_progress' where id = $1", [wo1]);
      await become(tx, claimsFor("technicianA"));
      await tx.query("select * from public.work_order_access($1)", [wo1]);
      await tx.query("select * from public.work_order_access($1)", [wo1]);
      return accessAudit(tx);
    });
    expect(audit).toHaveLength(2);
  });

  it("refused once the order is completed, and for drafts and cancelled orders; nothing audited", async () => {
    for (const status of ["completed", "cancelled"]) {
      const { result, audit } = await readAccess(claimsFor("technicianA"), setStatus(status));
      expect(result, status).toMatch(/Work order not found/);
      expect(audit, status).toEqual([]);
    }
    const draft = await readAccess(claimsFor("technicianA"), (tx) =>
      tx.query("update work_order set window_from = null, window_to = null where id = $1", [wo1]),
    );
    expect(draft.result).toMatch(/Work order not found/);
    expect(draft.audit).toEqual([]);
  });

  it("refused for another technician, another tenant, a one-factor session and office staff", async () => {
    const callers: [string, Claims][] = [
      ["technician2", technician2],
      ["technicianB", technicianB],
      ["technicianA aal1", claimsFor("technicianA", "aal1")],
      ...(["adminA", "dispatcherA", "owner1"] as Person[]).map(
        (p) => [p, claimsFor(p)] as [string, Claims],
      ),
    ];
    for (const [name, claims] of callers) {
      const { result, audit } = await readAccess(claims);
      expect(result, name).toMatch(/Work order not found/);
      expect(audit, name).toEqual([]);
    }
  });

  it("a property without access details: not found, nothing audited", async () => {
    const { result, audit } = await readAccess(claimsFor("technicianA"), (tx) =>
      tx.query("update property_access set deleted_at = now() where id = $1", [
        accessRows.p1Access.id,
      ]),
    );
    expect(result).toMatch(/No access details/);
    expect(audit).toEqual([]);
  });

  it("technicians no longer read the access table directly, even for an open order", async () => {
    const direct = await asUser(pg, claimsFor("technicianA"), (tx) =>
      rows(tx, "select id from property_access"),
    );
    expect(direct).toEqual([]);
    const office = await asUser(pg, claimsFor("dispatcherA"), (tx) =>
      rows<{ id: string }>(tx, "select id from property_access where id = $1", [
        accessRows.p1Access.id,
      ]),
    );
    expect(office).toHaveLength(1);
  });

  it("work_order_has_access_details says whether they can be read, without reading or auditing", async () => {
    const check = (
      claims: Claims,
      prepare: (tx: Transaction) => Promise<unknown> = async () => {},
    ) =>
      asOwner(pg, async (tx) => {
        await prepare(tx);
        await become(tx, claims);
        const value = (
          await rows<{ v: boolean }>(tx, "select public.work_order_has_access_details($1) as v", [
            wo1,
          ])
        )[0]!.v;
        return { value, audit: await accessAudit(tx) };
      });
    expect(await check(claimsFor("technicianA"))).toEqual({ value: true, audit: [] });
    expect((await check(claimsFor("technicianA"), setStatus("completed"))).value).toBe(false);
    expect((await check(technician2)).value).toBe(false);
    expect(
      (
        await check(claimsFor("technicianA"), (tx) =>
          tx.query("update property_access set deleted_at = now() where id = $1", [
            accessRows.p1Access.id,
          ]),
        )
      ).value,
    ).toBe(false);
  });

  it("a dispatcher written into technician_id by a data bug still gets nothing", async () => {
    // The assignment rules allow only technicians; skip them (triggers and foreign keys off),
    // as a data bug or a hand edit would. The role check must then still refuse: security
    // does not rest on technician_id alone.
    const assignDispatcher = async (tx: Transaction) => {
      await tx.exec("set local session_replication_role = replica");
      await tx.query("update work_order set technician_id = $1 where id = $2", [
        people.dispatcherA.id,
        wo1,
      ]);
      await tx.exec("set local session_replication_role = origin");
    };
    const seen = await asOwner(pg, async (tx) => {
      await assignDispatcher(tx);
      const assigned = (
        await rows<{ technician_id: string }>(
          tx,
          "select technician_id from work_order where id = $1",
          [wo1],
        )
      )[0]!.technician_id;
      await become(tx, claimsFor("dispatcherA"));
      // The helper is not callable by users: read it as the owner, with the dispatcher's claims.
      await tx.exec("reset role");
      const opened = (
        await rows<{ id: string | null }>(tx, "select (app.open_assigned_order($1)).id as id", [
          wo1,
        ])
      )[0]!.id;
      await become(tx, claimsFor("dispatcherA"));
      const hasAccess = (
        await rows<{ v: boolean }>(tx, "select public.work_order_has_access_details($1) as v", [
          wo1,
        ])
      )[0]!.v;
      return { assigned, opened, hasAccess };
    });
    expect(seen).toEqual({ assigned: people.dispatcherA.id, opened: null, hasAccess: false });

    const { result, audit } = await readAccess(claimsFor("dispatcherA"), assignDispatcher);
    expect(result).toMatch(/Work order not found/);
    expect(audit).toEqual([]);
  });

  it("a soft-deleted order: not found, nothing audited", async () => {
    const { result, audit } = await readAccess(claimsFor("technicianA"), (tx) =>
      tx.query("update work_order set deleted_at = now() where id = $1", [wo1]),
    );
    expect(result).toMatch(/Work order not found/);
    expect(audit).toEqual([]);
  });

  it("an access row with every field empty counts as none", async () => {
    // The fixture row has only a door code.
    const empty = (tx: Transaction) =>
      tx.query("update property_access set door_code = null where id = $1", [
        accessRows.p1Access.id,
      ]);
    const { result, audit } = await readAccess(claimsFor("technicianA"), empty);
    expect(result).toMatch(/No access details/);
    expect(audit).toEqual([]);
    const has = await asOwner(pg, async (tx) => {
      await empty(tx);
      await become(tx, claimsFor("technicianA"));
      return (
        await rows<{ v: boolean }>(tx, "select public.work_order_has_access_details($1) as v", [
          wo1,
        ])
      )[0]!.v;
    });
    expect(has).toBe(false);
  });

  // Data bugs the other rules normally prevent (triggers and foreign keys off): the tenant
  // checks must still hold on their own.
  const withoutRules = async (tx: Transaction, sql: string, params: unknown[]) => {
    await tx.exec("set local session_replication_role = replica");
    await tx.query(sql, params);
    await tx.exec("set local session_replication_role = origin");
  };

  it("an order of another tenant assigned to the technician by a data bug: refused", async () => {
    const foreignOrder = "00000000-0000-4000-8000-0000000009b1";
    const { result, audit } = await readAccess(
      claimsFor("technicianA"),
      (tx) =>
        withoutRules(
          tx,
          "insert into work_order (id, tenant_id, property_id, type, status, technician_id, window_from, window_to) values ($1, $2, $3, 'visit', 'scheduled', $4, '2030-01-08T07:00:00Z', '2030-01-08T09:00:00Z')",
          [foreignOrder, tenantB, properties.pB.id, people.technicianA.id],
        ),
      foreignOrder,
    );
    expect(result).toMatch(/Work order not found/);
    expect(audit).toEqual([]);
  });

  it("an access row of another tenant on the technician's property, by a data bug: not used", async () => {
    const { result, audit } = await readAccess(claimsFor("technicianA"), async (tx) => {
      await tx.query("update property_access set deleted_at = now() where id = $1", [
        accessRows.p1Access.id,
      ]);
      await withoutRules(
        tx,
        "insert into property_access (tenant_id, property_id, door_code) values ($1, $2, '9999')",
        [tenantB, properties.p1.id],
      );
    });
    expect(result).toMatch(/No access details/);
    expect(audit).toEqual([]);
  });

  it("nobody writes read entries by hand: the audit log stays insert-only for the functions", async () => {
    await expect(
      asUser(pg, claimsFor("technicianA"), (tx) =>
        tx.query(
          "insert into audit_log (tenant_id, object_type, object_id, action) values ($1, 'property_access', $2, 'read')",
          [tenantA, accessRows.p1Access.id],
        ),
      ),
    ).rejects.toThrow(/permission denied|row-level security/);
  });
});
