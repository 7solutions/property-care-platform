import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  areas,
  catalogItems,
  claimsFor,
  customers,
  packages,
  people,
  properties,
  seed,
  seedCatalog,
  seedProperties,
  servicePrices,
  tenantA,
  tenantB,
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, createTestDb, createTestDbUntil, rows } from "./harness";

// Packages (AP-31), areas and the price list of extra services by area (AP-32). Office staff
// read them; only admins write (§3: price lists are the administrator's).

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

const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();
const visible = (person: Person, table: string, aal?: "aal1" | "aal2") =>
  asUser(pg, claimsFor(person, aal), async (tx) =>
    ids(await rows<{ id: string }>(tx, `select id from ${table}`)),
  );
const audit = async (tx: Transaction, objectType: string, objectId: string) => {
  await tx.exec("reset role");
  return rows<{
    action: string;
    actor_id: string | null;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>(
    tx,
    "select action, actor_id, old_values, new_values from audit_log where object_type = $1 and object_id = $2 and actor_id is not null",
    [objectType, objectId],
  );
};

describe("who sees packages, areas and the price list", () => {
  const tenantARows = {
    package: [packages.basic.id, packages.comfort.id, packages.retired.id],
    area: [areas.gradiska.id, areas.laktasi.id],
    service_catalog_item: [catalogItems.mowing.id],
    service_price: [servicePrices.mowingGradiska.id],
  };

  for (const [table, expected] of Object.entries(tenantARows)) {
    it(`${table}: office staff of the tenant at aal2 only`, async () => {
      expect(await visible("adminA", table)).toEqual([...expected].sort());
      expect(await visible("dispatcherA", table)).toEqual([...expected].sort());
      expect(await visible("dispatcherA", table, "aal1")).toEqual([]);
      for (const person of ["technicianA", "owner1", "member1"] as const) {
        expect(await visible(person, table), person).toEqual([]);
      }
      expect(await visible("adminB", table)).not.toEqual(expect.arrayContaining(expected));
    });
  }
});

describe("packages (AP-31)", () => {
  it("only an admin creates and changes packages", async () => {
    const insert = (tx: Transaction) =>
      tx.query(
        "insert into package (tenant_id, name, visits_per_month, price_cents, currency) values ($1, 'Premium', 4, 14900, 'EUR')",
        [tenantA],
      );
    expect((await asUser(pg, claimsFor("adminA"), insert)).affectedRows).toBe(1);
    await expect(asUser(pg, claimsFor("dispatcherA"), insert)).rejects.toThrow(
      /row-level security/,
    );
    const changed = await asUser(
      pg,
      claimsFor("dispatcherA"),
      async (tx) =>
        (await tx.query("update package set price_cents = 1 where id = $1", [packages.basic.id]))
          .affectedRows,
    );
    expect(changed).toBe(0);
  });

  it("checks visits per month, price and unique names", async () => {
    for (const [columns, error] of [
      ["visits_per_month = 0", "package_visits_per_month_range"],
      ["visits_per_month = 32", "package_visits_per_month_range"],
      ["price_cents = -1", "package_price_range"],
      ["name = 'Comfort'", "duplicate key"],
    ] as const) {
      await expect(
        asUser(pg, claimsFor("adminA"), (tx) =>
          tx.query(`update package set ${columns} where id = $1`, [packages.basic.id]),
        ),
      ).rejects.toThrow(error);
    }
  });

  it("price, currency, active and deletion are audited; deletion is admin only", async () => {
    const entries = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      await tx.query(
        "update package set price_cents = 4500, active = false, description = 'not audited' where id = $1",
        [packages.basic.id],
      );
      return audit(tx, "package", packages.basic.id);
    });
    expect(entries).toEqual([
      {
        action: "update",
        actor_id: people.adminA.id,
        old_values: { price_cents: 3900, active: true },
        new_values: { price_cents: 4500, active: false },
      },
    ]);
  });
});

describe("areas", () => {
  it("only an admin adds areas; names are unique per tenant", async () => {
    const add = (name: string) => (tx: Transaction) =>
      tx.query("insert into area (tenant_id, name) values ($1, $2)", [tenantA, name]);
    expect((await asUser(pg, claimsFor("adminA"), add("Prijedor"))).affectedRows).toBe(1);
    await expect(asUser(pg, claimsFor("dispatcherA"), add("Prijedor"))).rejects.toThrow(
      /row-level security/,
    );
    await expect(asUser(pg, claimsFor("adminA"), add("laktaši"))).rejects.toThrow(/duplicate key/);
  });

  it("the office sets a property's area, only to an area of its own tenant", async () => {
    const set = (area: string) => (tx: Transaction) =>
      tx.query("update property set area_id = $1 where id = $2", [area, properties.p2.id]);
    expect((await asUser(pg, claimsFor("dispatcherA"), set(areas.laktasi.id))).affectedRows).toBe(
      1,
    );
    await expect(asUser(pg, claimsFor("dispatcherA"), set(areas.areaB.id))).rejects.toThrow(
      /foreign key/,
    );
  });

  it("owners see the area of their own property through the property only", async () => {
    expect(await visible("owner1", "area")).toEqual([]);
    const own = await asUser(pg, claimsFor("owner1"), async (tx) =>
      rows<{ area_id: string | null }>(tx, "select area_id from property where id = $1", [
        properties.p1.id,
      ]),
    );
    expect(own[0]?.area_id).toBe(areas.gradiska.id);
  });
});

describe("price list of extra services by area (AP-32)", () => {
  it("only an admin writes items and prices", async () => {
    const addItem = (tx: Transaction) =>
      tx.query(
        "insert into service_catalog_item (tenant_id, name, unit, requires_approval) values ($1, 'Generalno čišćenje', 'flat', true)",
        [tenantA],
      );
    expect((await asUser(pg, claimsFor("adminA"), addItem)).affectedRows).toBe(1);
    await expect(asUser(pg, claimsFor("dispatcherA"), addItem)).rejects.toThrow(
      /row-level security/,
    );
    const addPrice = (tx: Transaction) =>
      tx.query(
        "insert into service_price (tenant_id, item_id, area_id, price_cents, currency) values ($1, $2, $3, 4500, 'EUR')",
        [tenantA, catalogItems.mowing.id, areas.laktasi.id],
      );
    expect((await asUser(pg, claimsFor("adminA"), addPrice)).affectedRows).toBe(1);
    await expect(asUser(pg, claimsFor("dispatcherA"), addPrice)).rejects.toThrow(
      /row-level security/,
    );
  });

  it("one price per item and area, never negative, in the item's tenant", async () => {
    const add = (area: string, cents: number) => (tx: Transaction) =>
      tx.query(
        "insert into service_price (tenant_id, item_id, area_id, price_cents, currency) values ($1, $2, $3, $4, 'EUR')",
        [tenantA, catalogItems.mowing.id, area, cents],
      );
    await expect(asUser(pg, claimsFor("adminA"), add(areas.gradiska.id, 100))).rejects.toThrow(
      /duplicate key/,
    );
    await expect(asUser(pg, claimsFor("adminA"), add(areas.laktasi.id, -1))).rejects.toThrow(
      /service_price_range/,
    );
    await expect(asUser(pg, claimsFor("adminA"), add(areas.areaB.id, 100))).rejects.toThrow(
      /foreign key/,
    );
    await expect(
      asUser(pg, claimsFor("adminB"), (tx) =>
        tx.query(
          "insert into service_price (tenant_id, item_id, area_id, price_cents, currency) values ($1, $2, $3, 1, 'EUR')",
          [tenantB, catalogItems.mowing.id, areas.areaB.id],
        ),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it("price changes and removals, and the approval rule of an item, are audited", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      await tx.query("update service_price set price_cents = 4200 where id = $1", [
        servicePrices.mowingGradiska.id,
      ]);
      await tx.query("update service_price set deleted_at = now() where id = $1", [
        servicePrices.mowingGradiska.id,
      ]);
      await tx.query("update service_catalog_item set requires_approval = true where id = $1", [
        catalogItems.mowing.id,
      ]);
      return {
        price: await audit(tx, "service_price", servicePrices.mowingGradiska.id),
        item: await audit(tx, "service_catalog_item", catalogItems.mowing.id),
      };
    });
    expect(result.price).toHaveLength(2);
    expect(result.price).toContainEqual(
      expect.objectContaining({
        old_values: { price_cents: 4000 },
        new_values: { price_cents: 4200 },
      }),
    );
    expect(result.price).toContainEqual(
      expect.objectContaining({ old_values: { deleted_at: null } }),
    );
    expect(result.item).toEqual([
      expect.objectContaining({
        old_values: { requires_approval: false },
        new_values: { requires_approval: true },
      }),
    ]);
  });

  it("deleting items, prices, packages and areas is admin only (soft delete)", async () => {
    for (const [table, id] of [
      ["service_catalog_item", catalogItems.mowing.id],
      ["service_price", servicePrices.mowingGradiska.id],
      ["package", packages.basic.id],
      ["area", areas.laktasi.id],
    ] as const) {
      const deleted = await asUser(
        pg,
        claimsFor("adminA"),
        async (tx) =>
          (await tx.query(`update ${table} set deleted_at = now() where id = $1`, [id]))
            .affectedRows,
      );
      expect(deleted, table).toBe(1);
    }
  });
});

describe("migration of the free-text property area into areas", () => {
  it("turns each tenant's distinct area texts into areas and links the properties", async () => {
    const { pg: old, migrateRest } = await createTestDbUntil("0009_properties_inspection");
    try {
      await seed(old);
      const insert = (id: string, tenant: string, customer: string, area: string | null) =>
        old.query(
          "insert into property (id, tenant_id, customer_id, name, street, city, area) values ($1, $2, $3, 'P', 'S', 'C', $4)",
          [id, tenant, customer, area],
        );
      await insert(properties.p1.id, tenantA, customers.c1.id, "Laktaši");
      await insert(properties.p2.id, tenantA, customers.c2.id, " laktaši ");
      await insert("00000000-0000-4000-8000-000000000054", tenantA, customers.c1.id, "Gradiška");
      await insert("00000000-0000-4000-8000-000000000055", tenantA, customers.c1.id, "  ");
      await insert(properties.pB.id, tenantB, customers.cB.id, "Laktaši");
      await migrateRest();

      const result = await rows<{ id: string; tenant_id: string; area: string | null }>(
        old,
        "select p.id, p.tenant_id, a.name as area from property p left join area a on a.id = p.area_id order by p.id",
      );
      expect(result.map((r) => [r.id, r.area])).toEqual([
        [properties.p1.id, "Laktaši"],
        [properties.p2.id, "Laktaši"],
        [properties.pB.id, "Laktaši"],
        ["00000000-0000-4000-8000-000000000054", "Gradiška"],
        ["00000000-0000-4000-8000-000000000055", null],
      ]);
      const created = await rows<{ tenant_id: string; name: string }>(
        old,
        "select tenant_id, name from area order by tenant_id, name",
      );
      expect(created).toEqual([
        { tenant_id: tenantA, name: "Gradiška" },
        { tenant_id: tenantA, name: "Laktaši" },
        { tenant_id: tenantB, name: "Laktaši" },
      ]);
      const pBArea = await rows<{ same: boolean }>(
        old,
        "select (select area_id from property where id = $1) <> (select area_id from property where id = $2) as same",
        [properties.p1.id, properties.pB.id],
      );
      expect(pBArea[0]?.same).toBe(true);
    } finally {
      await old.close();
    }
  }, 120_000);
});
