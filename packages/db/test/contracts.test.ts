import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  customers,
  packages,
  people,
  properties,
  seed,
  seedCatalog,
  seedProperties,
  tenantA,
  tenantB,
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, becomeService, createTestDb, rows } from "./harness";

// Contracts (docs/fsd.md §5 D, AP-30 and AP-31; decisions of 2026-12-07): the office prepares
// drafts at the package price, only an admin activates and sets prices, the terms of an active
// contract never change, and package price changes never reach existing contracts.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

type ContractRow = {
  id: string;
  status: string;
  price_cents: number;
  currency: string;
  package_name: string;
  visits_per_month: number;
  included_services: string[];
  start_date: string;
  end_date: string | null;
  activated_at: string | null;
  activated_by: string | null;
};

const p1 = properties.p1;
const contractColumns =
  "id, status, price_cents, currency, package_name, visits_per_month, included_services, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date, activated_at, activated_by";

/** Inserts a draft on p1 (customer c1) with the given columns, returning the row. */
async function insertDraft(tx: Transaction, columns: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    tenant_id: tenantA,
    customer_id: customers.c1.id,
    property_id: p1.id,
    package_id: packages.basic.id,
    start_date: "2027-01-01",
    ...columns,
  };
  const names = Object.keys(values);
  const [row] = await rows<ContractRow>(
    tx,
    `insert into contract (${names.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning ${contractColumns}`,
    Object.values(values),
  );
  return row!;
}

/** As the table owner: a draft, then activated by adminA. */
async function activeContract(tx: Transaction, columns: Record<string, unknown> = {}) {
  await become(tx, claimsFor("adminA"));
  const draft = await insertDraft(tx, columns);
  await tx.query("update contract set status = 'active' where id = $1", [draft.id]);
  return draft.id;
}

const audit = async (tx: Transaction, objectId: string) => {
  await tx.exec("reset role");
  return rows<{
    action: string;
    actor_id: string | null;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>(
    tx,
    "select action, actor_id, old_values, new_values from audit_log where object_type = 'contract' and object_id = $1 order by created_at, action",
    [objectId],
  );
};

describe("contract: who sees what", () => {
  const seenBy = (person: Person, aal?: "aal1" | "aal2") =>
    asOwner(pg, async (tx) => {
      await activeContract(tx);
      await become(tx, claimsFor(person, aal));
      return (await rows(tx, "select id from contract")).length;
    });

  it("office staff of the tenant at aal2 see contracts", async () => {
    expect(await seenBy("adminA")).toBe(1);
    expect(await seenBy("dispatcherA")).toBe(1);
    expect(await seenBy("dispatcherA", "aal1")).toBe(0);
    expect(await seenBy("adminB")).toBe(0);
  });

  it("the owner sees their contract; family members, other owners and technicians do not", async () => {
    expect(await seenBy("owner1")).toBe(1);
    expect(await seenBy("member1")).toBe(0);
    expect(await seenBy("owner2")).toBe(0);
    expect(await seenBy("ownerB")).toBe(0);
    expect(await seenBy("technicianA")).toBe(0);
  });

  it("drafts stay with the office until activated", async () => {
    const seen = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await insertDraft(tx);
      await become(tx, claimsFor("owner1"));
      return (await rows(tx, "select id from contract")).length;
    });
    expect(seen).toBe(0);
  });

  it("owners cannot write contracts", async () => {
    await expect(asUser(pg, claimsFor("owner1"), (tx) => insertDraft(tx))).rejects.toThrow(
      /row-level security|permission denied/,
    );
  });
});

describe("contract: drafts by the office, at the package price", () => {
  it("a dispatcher creates a draft; price, currency and package terms are copied in", async () => {
    const row = await asUser(pg, claimsFor("dispatcherA"), (tx) => insertDraft(tx));
    expect(row).toMatchObject({
      status: "draft",
      price_cents: 3900,
      currency: "EUR",
      package_name: "Basic",
      visits_per_month: 1,
      included_services: ["Provjetravanje"],
      activated_at: null,
    });
  });

  it("whatever package terms are sent, the package's own are copied", async () => {
    const row = await asUser(pg, claimsFor("adminA"), (tx) =>
      insertDraft(tx, {
        package_name: "Gold",
        visits_per_month: 9,
        included_services: ["Everything"],
        currency: "BAM",
      }),
    );
    expect(row).toMatchObject({
      package_name: "Basic",
      visits_per_month: 1,
      included_services: ["Provjetravanje"],
      currency: "EUR",
    });
  });

  it("only an admin sets a different price", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) => insertDraft(tx, { price_cents: 2000 })),
    ).rejects.toThrow(/Only an admin can set a contract price/);
    expect(
      (await asUser(pg, claimsFor("adminA"), (tx) => insertDraft(tx, { price_cents: 3500 })))
        .price_cents,
    ).toBe(3500);
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("adminA"));
        const draft = await insertDraft(tx);
        await become(tx, claimsFor("dispatcherA"));
        await tx.query("update contract set price_cents = 100 where id = $1", [draft.id]);
      }),
    ).rejects.toThrow(/Only an admin can set a contract price/);
  });

  it("changing the package of a draft copies the new terms and, by default, its price", async () => {
    const row = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const draft = await insertDraft(tx);
      const [changed] = await rows<ContractRow>(
        tx,
        `update contract set package_id = $1, notice_period_days = 60 where id = $2 returning ${contractColumns}`,
        [packages.comfort.id, draft.id],
      );
      return changed;
    });
    expect(row).toMatchObject({
      package_name: "Comfort",
      visits_per_month: 2,
      price_cents: 7900,
    });
  });

  it("an inactive or deleted package cannot be chosen", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => insertDraft(tx, { package_id: packages.retired.id })),
    ).rejects.toThrow(/package is not available/);
    await expect(
      asOwner(pg, async (tx) => {
        await tx.query("update package set deleted_at = now() where id = $1", [
          packages.comfort.id,
        ]);
        await become(tx, claimsFor("adminA"));
        await insertDraft(tx, { package_id: packages.comfort.id });
      }),
    ).rejects.toThrow(/package is not available/);
  });

  it("the package, customer and property must be of the same tenant and belong together", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        insertDraft(tx, { package_id: packages.packageB.id }),
      ),
    ).rejects.toThrow(/foreign key|package is not available/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => insertDraft(tx, { customer_id: customers.c2.id })),
    ).rejects.toThrow(/foreign key/);
    await expect(
      asUser(pg, claimsFor("adminB"), (tx) =>
        insertDraft(tx, { tenant_id: tenantB, package_id: packages.packageB.id }),
      ),
    ).rejects.toThrow(/foreign key|row-level security/);
  });

  it("one draft per property at a time", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), async (tx) => {
        await insertDraft(tx);
        await insertDraft(tx);
      }),
    ).rejects.toThrow(/duplicate key/);
  });

  it("checks limits, deadline, notice period and dates", async () => {
    for (const [columns, constraint] of [
      [{ limit_without_approval_cents: -1 }, "contract_limit_without_approval_range"],
      [{ emergency_limit_cents: -1 }, "contract_emergency_limit_range"],
      [{ response_deadline_hours: 0 }, "contract_response_deadline_range"],
      [{ notice_period_days: 400 }, "contract_notice_period_range"],
      [{ end_date: "2026-12-31" }, "contract_end_after_start"],
    ] as const) {
      await expect(
        asUser(pg, claimsFor("adminA"), (tx) => insertDraft(tx, columns)),
      ).rejects.toThrow(constraint);
    }
  });

  it("defaults: 50 € without approval, 150 € emergency, 48 h response, 30 days notice", async () => {
    const row = await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const draft = await insertDraft(tx);
      return (
        await rows(
          tx,
          "select limit_without_approval_cents, emergency_limit_cents, response_deadline_hours, notice_period_days from contract where id = $1",
          [draft.id],
        )
      )[0];
    });
    expect(row).toEqual({
      limit_without_approval_cents: 5000,
      emergency_limit_cents: 15000,
      response_deadline_hours: 48,
      notice_period_days: 30,
    });
  });
});

describe("contract: activation and fixed terms", () => {
  it("only an admin activates; activation records when and by whom", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) => insertDraft(tx, { status: "active" })),
    ).rejects.toThrow(/Only an admin can activate a contract/);
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        const draft = await insertDraft(tx);
        await tx.query("update contract set status = 'active' where id = $1", [draft.id]);
      }),
    ).rejects.toThrow(/Only an admin can activate a contract/);
    const row = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx);
      return (
        await rows<ContractRow>(tx, `select ${contractColumns} from contract where id = $1`, [id])
      )[0];
    });
    expect(row?.status).toBe("active");
    expect(row?.activated_by).toBe(people.adminA.id);
    expect(row?.activated_at).not.toBeNull();
  });

  it("package, price, currency, start date and package terms of an active contract never change, for any role", async () => {
    for (const change of [
      "price_cents = 100",
      `package_id = '${packages.comfort.id}'`,
      "currency = 'BAM'",
      "start_date = '2027-02-01'",
      "package_name = 'X'",
      "visits_per_month = 9",
      "included_services = '{}'",
      "status = 'draft'",
    ]) {
      for (const actor of ["admin", "service role", "table owner"] as const) {
        await expect(
          asOwner(pg, async (tx) => {
            const id = await activeContract(tx);
            if (actor === "service role") await becomeService(tx);
            if (actor === "table owner") await tx.exec("reset role");
            await tx.query(`update contract set ${change} where id = $1`, [id]);
          }),
          `${actor}: ${change}`,
        ).rejects.toThrow(/terms of an active contract cannot be changed/);
      }
    }
  });

  it("an admin changes limits, deadline, authority and notice period of an active contract; a dispatcher cannot", async () => {
    const updated = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx);
      return (
        await tx.query(
          "update contract set limit_without_approval_cents = 8000, emergency_limit_cents = 20000, response_deadline_hours = 24, notice_period_days = 60, scope_of_authority = 'Ključ kod komšije' where id = $1",
          [id],
        )
      ).affectedRows;
    });
    expect(updated).toBe(1);
    await expect(
      asOwner(pg, async (tx) => {
        const id = await activeContract(tx);
        await become(tx, claimsFor("dispatcherA"));
        await tx.query("update contract set emergency_limit_cents = 1 where id = $1", [id]);
      }),
    ).rejects.toThrow(/Only an admin can change an active contract/);
  });

  it("package price changes never reach existing contracts", async () => {
    const row = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx);
      await tx.exec("reset role");
      await tx.query(
        "update package set price_cents = 9900, visits_per_month = 3, included_services = '{Novo}' where id = $1",
        [packages.basic.id],
      );
      return (
        await rows<ContractRow>(tx, `select ${contractColumns} from contract where id = $1`, [id])
      )[0];
    });
    expect(row).toMatchObject({
      price_cents: 3900,
      visits_per_month: 1,
      included_services: ["Provjetravanje"],
    });
  });

  it("two active contracts of one property may not overlap", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await activeContract(tx);
        const second = await insertDraft(tx, { start_date: "2027-06-01" });
        await tx.query("update contract set status = 'active' where id = $1", [second.id]);
      }),
    ).rejects.toThrow(/overlaps another active contract/);
    const ok = await asOwner(pg, async (tx) => {
      const first = await activeContract(tx);
      await tx.query("update contract set end_date = '2027-05-31' where id = $1", [first]);
      const second = await insertDraft(tx, { start_date: "2027-06-01" });
      return (await tx.query("update contract set status = 'active' where id = $1", [second.id]))
        .affectedRows;
    });
    expect(ok).toBe(1);
  });
});

// A new database connection has no cached plans. `discard plans` gives the same state inside
// one PGlite session, so each update below runs the contract trigger as the first contract
// statement on a fresh connection would. The trigger used to read pkg.price_cents in a check
// on every path, which on a fresh plan fails with "record pkg is not assigned yet" for every
// update that does not change the package (fixed in migration 0026).
describe("contract: updates on a fresh connection", () => {
  const fresh = (tx: Transaction) => tx.exec("discard plans");

  it("an admin activates a draft, changes limits and sets the end date", async () => {
    const row = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      const draft = await insertDraft(tx);
      await fresh(tx);
      await tx.query("update contract set status = 'active' where id = $1", [draft.id]);
      await fresh(tx);
      await tx.query("update contract set emergency_limit_cents = 20000 where id = $1", [draft.id]);
      await fresh(tx);
      return (
        await rows<ContractRow & { emergency_limit_cents: number }>(
          tx,
          `update contract set end_date = '2027-06-30' where id = $1 returning ${contractColumns}, emergency_limit_cents`,
          [draft.id],
        )
      )[0];
    });
    expect(row).toMatchObject({
      status: "active",
      end_date: "2027-06-30",
      emergency_limit_cents: 20000,
    });
  });

  it("a dispatcher edits a draft; the price rules still hold", async () => {
    const notes = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const draft = await insertDraft(tx);
      await fresh(tx);
      return (
        await rows<{ notes: string }>(
          tx,
          "update contract set notes = 'Ključ kod komšije' where id = $1 returning notes",
          [draft.id],
        )
      )[0]?.notes;
    });
    expect(notes).toBe("Ključ kod komšije");
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        const draft = await insertDraft(tx);
        await fresh(tx);
        await tx.query("update contract set price_cents = 100 where id = $1", [draft.id]);
      }),
    ).rejects.toThrow(/Only an admin can set a contract price/);
    const switched = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const draft = await insertDraft(tx);
      await fresh(tx);
      return (
        await rows<ContractRow>(
          tx,
          `update contract set package_id = $2 where id = $1 returning ${contractColumns}`,
          [draft.id, packages.comfort.id],
        )
      )[0];
    });
    expect(switched).toMatchObject({
      package_name: packages.comfort.name,
      price_cents: packages.comfort.priceCents,
    });
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        const draft = await insertDraft(tx);
        await fresh(tx);
        await tx.query("update contract set package_id = $2, price_cents = 1 where id = $1", [
          draft.id,
          packages.comfort.id,
        ]);
      }),
    ).rejects.toThrow(/Only an admin can set a contract price/);
  });

  it("the service role and the table owner update a contract", async () => {
    const byService = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx);
      await becomeService(tx);
      await fresh(tx);
      return (await tx.query("update contract set end_date = '2027-09-30' where id = $1", [id]))
        .affectedRows;
    });
    expect(byService).toBe(1);
    const byOwner = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx);
      await tx.exec("reset role");
      await fresh(tx);
      return (await tx.query("update contract set notes = 'x' where id = $1", [id])).affectedRows;
    });
    expect(byOwner).toBe(1);
  });
});

describe("contract: ending", () => {
  it("an admin sets the end date (the last day); a dispatcher cannot", async () => {
    const row = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx);
      return (
        await rows<ContractRow>(
          tx,
          `update contract set end_date = '2027-03-31' where id = $1 returning ${contractColumns}`,
          [id],
        )
      )[0];
    });
    expect(row).toMatchObject({ status: "active", end_date: "2027-03-31" });
    await expect(
      asOwner(pg, async (tx) => {
        const id = await activeContract(tx);
        await become(tx, claimsFor("dispatcherA"));
        await tx.query("update contract set end_date = '2027-03-31' where id = $1", [id]);
      }),
    ).rejects.toThrow(/Only an admin can change an active contract/);
  });

  it("an end date in the past marks the contract ended at once", async () => {
    const status = await asOwner(pg, async (tx) => {
      const id = await activeContract(tx, { start_date: "2020-01-01" });
      return (
        await rows<{ status: string }>(
          tx,
          "update contract set end_date = '2020-12-31' where id = $1 returning status",
          [id],
        )
      )[0]?.status;
    });
    expect(status).toBe("ended");
  });

  it("an ended contract cannot be changed at all, also when only its end date has passed", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const id = await activeContract(tx, { start_date: "2020-01-01" });
        await tx.query("update contract set end_date = '2020-12-31' where id = $1", [id]);
        await tx.query("update contract set notes = 'x' where id = $1", [id]);
      }),
    ).rejects.toThrow(/An ended contract cannot be changed/);
    // Ended by date only: status still 'active' (no daily job yet), written by the table owner.
    await expect(
      asOwner(pg, async (tx) => {
        const id = await activeContract(tx, { start_date: "2020-01-01" });
        await tx.exec("reset role");
        await tx.exec("alter table contract disable trigger user");
        await tx.query("update contract set end_date = '2020-12-31' where id = $1", [id]);
        await tx.exec("alter table contract enable trigger user");
        await become(tx, claimsFor("adminA"));
        await tx.query("update contract set notes = 'x' where id = $1", [id]);
      }),
    ).rejects.toThrow(/An ended contract cannot be changed/);
  });

  it("app.contract_effective_status derives ended from the end date", async () => {
    const result = await asOwner(pg, async (tx) =>
      rows<{ a: string; b: string; c: string; d: string }>(
        tx,
        // "Today" is the date in the properties' time zone, not the server's.
        `with t as (select (now() at time zone 'Europe/Sarajevo')::date as today)
         select app.contract_effective_status('active', today) as a,
                app.contract_effective_status('active', today - 1) as b,
                app.contract_effective_status('ended', null) as c,
                app.contract_effective_status('draft', today - 1) as d from t`,
      ),
    );
    expect(result[0]).toEqual({ a: "active", b: "ended", c: "ended", d: "draft" });
  });
});

describe("contract: deletion, keys and audit", () => {
  it("only an admin deletes, and only drafts", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        const draft = await insertDraft(tx);
        await tx.query("update contract set deleted_at = now() where id = $1", [draft.id]);
      }),
    ).rejects.toThrow(/Only an admin can delete or restore a contract/);
    await expect(
      asOwner(pg, async (tx) => {
        const id = await activeContract(tx);
        await tx.query("update contract set deleted_at = now() where id = $1", [id]);
      }),
    ).rejects.toThrow(/Only a draft contract can be deleted/);
    const deleted = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      const draft = await insertDraft(tx);
      return (await tx.query("update contract set deleted_at = now() where id = $1", [draft.id]))
        .affectedRows;
    });
    expect(deleted).toBe(1);
  });

  it("customer and property of a contract never change", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("adminA"));
        const draft = await insertDraft(tx);
        await tx.query("update contract set property_id = $1 where id = $2", [
          properties.p2.id,
          draft.id,
        ]);
      }),
    ).rejects.toThrow(/property_id of contract cannot be changed/);
  });

  it("creation, activation, limits and the end date are audited with the actor", async () => {
    const entries = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const draft = await insertDraft(tx);
      await become(tx, claimsFor("adminA"));
      await tx.query("update contract set status = 'active' where id = $1", [draft.id]);
      await tx.query(
        "update contract set emergency_limit_cents = 20000, end_date = '2027-12-31' where id = $1",
        [draft.id],
      );
      await tx.query("update contract set notes = 'not audited' where id = $1", [draft.id]);
      return audit(tx, draft.id);
    });
    // Rows of one transaction share created_at, so they are matched by content, not order.
    expect(entries).toHaveLength(3);
    expect(entries).toContainEqual(
      expect.objectContaining({
        action: "insert",
        actor_id: people.dispatcherA.id,
        new_values: expect.objectContaining({
          status: "draft",
          price_cents: 3900,
          currency: "EUR",
          package_id: packages.basic.id,
        }),
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        action: "update",
        actor_id: people.adminA.id,
        old_values: { status: "draft" },
        new_values: { status: "active" },
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        actor_id: people.adminA.id,
        old_values: { emergency_limit_cents: 15000, end_date: null },
        new_values: { emergency_limit_cents: 20000, end_date: "2027-12-31" },
      }),
    );
  });
});
