import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  accessRows,
  assets,
  claimsFor,
  customers,
  people,
  properties,
  rooms,
  seed,
  seedProperties,
  tenantA,
  type Person,
} from "./fixtures";
import { asOwner, asService, asUser, become, becomeService, createTestDb, rows } from "./harness";

// Properties, access details, rooms and equipment (docs/fsd.md §5 C, AP-20 and AP-22).

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();
const visible = (person: Person, table: string, aal?: "aal1" | "aal2") =>
  asUser(pg, claimsFor(person, aal), async (tx) =>
    ids(await rows<{ id: string }>(tx, `select id from ${table}`)),
  );
const affected = async (tx: Transaction, sql: string, params: unknown[] = []) =>
  (await tx.query(sql, params)).affectedRows ?? 0;
const audit = async (tx: Transaction, objectType: string, objectId: string) => {
  await tx.exec("reset role");
  return rows<{
    action: string;
    actor_id: string | null;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>(
    tx,
    "select action, actor_id, old_values, new_values from audit_log where object_type = $1 and object_id = $2 and actor_id is not null order by created_at",
    [objectType, objectId],
  );
};

describe("property: who sees what", () => {
  it("office staff at aal2 see every property of their tenant only", async () => {
    expect(await visible("adminA", "property")).toEqual(
      [properties.p1.id, properties.p2.id].sort(),
    );
    expect(await visible("dispatcherA", "property")).toEqual(
      [properties.p1.id, properties.p2.id].sort(),
    );
    expect(await visible("adminB", "property")).toEqual([properties.pB.id]);
  });

  it("owners and members see the properties of their customers only", async () => {
    expect(await visible("owner1", "property")).toEqual([properties.p1.id]);
    expect(await visible("member1", "property")).toEqual([properties.p1.id]);
    expect(await visible("owner2", "property")).toEqual([properties.p2.id]);
    expect(await visible("ownerB", "property")).toEqual([properties.pB.id]);
  });

  it("technicians and office staff without two-factor login see none", async () => {
    expect(await visible("technicianA", "property")).toEqual([]);
    expect(await visible("dispatcherA", "property", "aal1")).toEqual([]);
  });

  it("a soft-deleted property, or one of a deleted customer, is hidden from owners", async () => {
    const seen = (sql: string, id: string) =>
      asOwner(pg, async (tx) => {
        await tx.query(sql, [id]);
        await become(tx, claimsFor("owner1"));
        return {
          properties: ids(await rows<{ id: string }>(tx, "select id from property")),
          rooms: ids(await rows<{ id: string }>(tx, "select id from room")),
          assets: ids(await rows<{ id: string }>(tx, "select id from asset")),
        };
      });
    const empty = { properties: [], rooms: [], assets: [] };
    expect(
      await seen("update property set deleted_at = now() where id = $1", properties.p1.id),
    ).toEqual(empty);
    expect(
      await seen("update customer set deleted_at = now() where id = $1", customers.c1.id),
    ).toEqual(empty);
  });
});

describe("property: changes", () => {
  it("office staff create and edit properties of their tenant's customers", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query(
        "insert into property (tenant_id, customer_id, name, street, city) values ($1, $2, 'New', 'S', 'Laktaši')",
        [tenantA, customers.c2.id],
      );
      expect(
        await affected(tx, "update property set notes = 'x' where id = $1", [properties.p1.id]),
      ).toBe(1);
    });
  });

  it("a property cannot belong to a customer of another tenant", async () => {
    await expect(
      asService(pg, (tx) =>
        tx.query(
          "insert into property (tenant_id, customer_id, name, street, city) values ($1, $2, 'X', 'S', 'C')",
          [tenantA, customers.cB.id],
        ),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it("owners, members and technicians cannot create or edit properties", async () => {
    for (const person of ["owner1", "member1", "technicianA"] as const) {
      await expect(
        asUser(pg, claimsFor(person), (tx) =>
          tx.query(
            "insert into property (tenant_id, customer_id, name, street, city) values ($1, $2, 'X', 'S', 'C')",
            [tenantA, customers.c1.id],
          ),
        ),
      ).rejects.toThrow();
      await asUser(pg, claimsFor(person), async (tx) => {
        expect(
          await affected(tx, "update property set notes = 'x' where id = $1", [properties.p1.id]),
        ).toBe(0);
      });
    }
  });

  it("only an admin soft-deletes a property, and it is audited", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("update property set deleted_at = now() where id = $1", [properties.p1.id]),
      ),
    ).rejects.toThrow(/Only an admin/);
    await asUser(pg, claimsFor("adminA"), async (tx) => {
      expect(
        await affected(tx, "update property set deleted_at = now() where id = $1", [
          properties.p1.id,
        ]),
      ).toBe(1);
      const rowsAudited = await audit(tx, "property", properties.p1.id);
      expect(rowsAudited).toHaveLength(1);
      expect(rowsAudited[0]!.old_values).toEqual({ deleted_at: null });
    });
  });

  it("status changes are audited, other edits are not", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("update property set notes = 'n', city = 'Banja Luka' where id = $1", [
        properties.p2.id,
      ]);
      await tx.query("update property set status = 'inactive' where id = $1", [properties.p2.id]);
      expect(await audit(tx, "property", properties.p2.id)).toEqual([
        {
          action: "update",
          actor_id: people.dispatcherA.id,
          old_values: { status: "active" },
          new_values: { status: "inactive" },
        },
      ]);
    });
  });

  it("a property never moves to another customer, not even by the service role", async () => {
    await expect(
      asService(pg, (tx) =>
        tx.query("update property set customer_id = $1 where id = $2", [
          customers.c2.id,
          properties.p1.id,
        ]),
      ),
    ).rejects.toThrow(/customer_id of property cannot be changed/);
  });

  it("the search text has no Bosnian diacritics", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query(
        "update property set name = 'Vikendica Đurić', city = 'Laktaši' where id = $1",
        [properties.p1.id],
      );
      const [row] = await rows<{ search_text: string }>(
        tx,
        "select search_text from property where id = $1",
        [properties.p1.id],
      );
      expect(row!.search_text).toContain("Vikendica Duric");
      expect(row!.search_text).toContain("Laktasi");
    });
  });
});

describe("property_access (office only, §12)", () => {
  it("office staff at aal2 see access details of their tenant", async () => {
    expect(await visible("dispatcherA", "property_access")).toEqual([accessRows.p1Access.id]);
    expect(await visible("adminB", "property_access")).toEqual([accessRows.pBAccess.id]);
  });

  it("owners, members, technicians and office staff at aal1 see none", async () => {
    for (const person of ["owner1", "member1", "technicianA"] as const) {
      expect(await visible(person, "property_access")).toEqual([]);
    }
    expect(await visible("adminA", "property_access", "aal1")).toEqual([]);
  });

  it("one record per property", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("insert into property_access (tenant_id, property_id) values ($1, $2)", [
          tenantA,
          properties.p1.id,
        ]),
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it("changes are audited by field name, never with the codes", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("update property_access set door_code = '9999', notes = 'x' where id = $1", [
        accessRows.p1Access.id,
      ]);
      const [row, ...more] = await audit(tx, "property_access", accessRows.p1Access.id);
      expect(more).toEqual([]);
      expect(row).toMatchObject({ action: "update", actor_id: people.dispatcherA.id });
      expect(row!.new_values).toEqual({ changed: ["door_code", "notes"] });
      expect(JSON.stringify(row)).not.toContain("9999");
      expect(JSON.stringify(row)).not.toContain("4711");
    });
  });

  it("owners cannot write access details", async () => {
    await asUser(pg, claimsFor("owner1"), async (tx) => {
      expect(
        await affected(tx, "update property_access set door_code = '0000' where id = $1", [
          accessRows.p1Access.id,
        ]),
      ).toBe(0);
    });
  });
});

describe("room and asset", () => {
  it("owners see the rooms and equipment of their property only", async () => {
    expect(await visible("owner1", "room")).toEqual([rooms.r1Kitchen.id, rooms.r1Boiler.id].sort());
    expect(await visible("owner2", "room")).toEqual([rooms.r2Living.id]);
    expect(await visible("owner1", "asset")).toEqual([assets.a1Boiler.id]);
    expect(await visible("owner2", "asset")).toEqual([]);
    expect(await visible("technicianA", "room")).toEqual([]);
  });

  it("owners do not see removed rooms; office staff do", async () => {
    const seen = (person: Person) =>
      asOwner(pg, async (tx) => {
        await tx.query("update room set deleted_at = now() where id = $1", [rooms.r1Boiler.id]);
        await become(tx, claimsFor(person));
        return ids(await rows<{ id: string }>(tx, "select id from room"));
      });
    expect(await seen("owner1")).toEqual([rooms.r1Kitchen.id]);
    expect(await seen("dispatcherA")).toContain(rooms.r1Boiler.id);
  });

  it("office staff add, rename, reorder and remove rooms and equipment", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query(
        "insert into room (tenant_id, property_id, name, sort_order) values ($1, $2, 'Garaža', 3)",
        [tenantA, properties.p1.id],
      );
      expect(
        await affected(
          tx,
          "update room set name = 'Kuhinja i trpezarija', sort_order = 5 where id = $1",
          [rooms.r1Kitchen.id],
        ),
      ).toBe(1);
      expect(
        await affected(tx, "update room set deleted_at = now() where id = $1", [rooms.r1Boiler.id]),
      ).toBe(1);
      await tx.query(
        "insert into asset (tenant_id, property_id, type, installed_year) values ($1, $2, 'air_conditioner', 2021)",
        [tenantA, properties.p1.id],
      );
      expect(
        await affected(tx, "update asset set deleted_at = now() where id = $1", [
          assets.a1Boiler.id,
        ]),
      ).toBe(1);
    });
  });

  it("owners cannot change rooms or equipment", async () => {
    await asUser(pg, claimsFor("owner1"), async (tx) => {
      expect(
        await affected(tx, "update room set name = 'x' where id = $1", [rooms.r1Kitchen.id]),
      ).toBe(0);
      expect(
        await affected(tx, "update asset set notes = 'x' where id = $1", [assets.a1Boiler.id]),
      ).toBe(0);
    });
    await expect(
      asUser(pg, claimsFor("owner1"), (tx) =>
        tx.query("insert into room (tenant_id, property_id, name) values ($1, $2, 'x')", [
          tenantA,
          properties.p1.id,
        ]),
      ),
    ).rejects.toThrow();
  });

  it("rooms and equipment stay with their property and tenant", async () => {
    await expect(
      asService(pg, (tx) =>
        tx.query("update room set property_id = $1 where id = $2", [
          properties.p2.id,
          rooms.r1Kitchen.id,
        ]),
      ),
    ).rejects.toThrow(/property_id of room cannot be changed/);
    await expect(
      asService(pg, (tx) =>
        tx.query("insert into room (tenant_id, property_id, name) values ($1, $2, 'x')", [
          tenantA,
          properties.pB.id,
        ]),
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      asOwner(pg, async (tx) => {
        await becomeService(tx);
        await tx.query("update asset set property_id = $1 where id = $2", [
          properties.p2.id,
          assets.a1Boiler.id,
        ]);
      }),
    ).rejects.toThrow(/property_id of asset cannot be changed/);
  });

  it("year and dates of equipment are checked", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("update asset set installed_year = 1700 where id = $1", [assets.a1Boiler.id]),
      ),
    ).rejects.toThrow(/asset_installed_year_range/);
  });
});
