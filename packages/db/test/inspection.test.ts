import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  people,
  properties,
  rooms,
  seed,
  seedProperties,
  tenantA,
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, becomeService, createTestDb, rows } from "./harness";

// The initial inspection (AP-21): photos per room, installations, meters, risks; a locked
// record once completed, with admin addenda below it.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const locked = /completed inspection cannot be changed/;

/** As the migration owner: a draft inspection of p1 with one room entry and one photo. */
async function draft(tx: Transaction) {
  const [inspection] = await rows<{ id: string }>(
    tx,
    "insert into inspection (tenant_id, property_id, inspected_on) values ($1, $2, '2026-12-07') returning id",
    [tenantA, properties.p1.id],
  );
  const inspectionId = inspection!.id;
  const [entry] = await rows<{ id: string }>(
    tx,
    "insert into inspection_room (tenant_id, property_id, inspection_id, room_id, condition, note) values ($1, $2, $3, $4, 'attention', 'Vlaga') returning id",
    [tenantA, properties.p1.id, inspectionId, rooms.r1Kitchen.id],
  );
  const [photo] = await rows<{ id: string }>(
    tx,
    "insert into photo (tenant_id, property_id, inspection_id, room_id, storage_path, content_type, size_bytes) values ($1, $2, $3, $4, $5, 'image/jpeg', 1000) returning id",
    [
      tenantA,
      properties.p1.id,
      inspectionId,
      rooms.r1Kitchen.id,
      `${tenantA}/${properties.p1.id}/${inspectionId}/a.jpg`,
    ],
  );
  return { inspectionId, entryId: entry!.id, photoId: photo!.id };
}

async function complete(tx: Transaction, inspectionId: string, person: Person = "dispatcherA") {
  await become(tx, claimsFor(person));
  await tx.query("update inspection set status = 'completed' where id = $1", [inspectionId]);
  await tx.exec("reset role");
}

describe("draft inspection", () => {
  it("office staff create one initial inspection per property", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("insert into inspection (tenant_id, property_id) values ($1, $2)", [
        tenantA,
        properties.p1.id,
      ]);
      await expect(
        tx.query("insert into inspection (tenant_id, property_id) values ($1, $2)", [
          tenantA,
          properties.p1.id,
        ]),
      ).rejects.toThrow(/duplicate key/);
    });
  });

  it("owners and technicians cannot create one", async () => {
    for (const person of ["owner1", "technicianA"] as const) {
      await expect(
        asUser(pg, claimsFor(person), (tx) =>
          tx.query("insert into inspection (tenant_id, property_id) values ($1, $2)", [
            tenantA,
            properties.p1.id,
          ]),
        ),
      ).rejects.toThrow();
    }
  });

  it("is hidden from owners and members, with its rooms and photos", async () => {
    for (const person of ["owner1", "member1"] as const) {
      const seen = await asOwner(pg, async (tx) => {
        await draft(tx);
        await become(tx, claimsFor(person));
        return [
          ...(await rows(tx, "select id from inspection")),
          ...(await rows(tx, "select id from inspection_room")),
          ...(await rows(tx, "select id from photo")),
        ];
      });
      expect(seen).toEqual([]);
    }
  });

  it("office staff edit it, and add and remove photos", async () => {
    await asOwner(pg, async (tx) => {
      const { inspectionId, photoId, entryId } = await draft(tx);
      await become(tx, claimsFor("dispatcherA"));
      expect(
        (await tx.query("update inspection set risks = 'Stablo' where id = $1", [inspectionId]))
          .affectedRows,
      ).toBe(1);
      expect(
        (await tx.query("update inspection_room set condition = 'good' where id = $1", [entryId]))
          .affectedRows,
      ).toBe(1);
      expect((await tx.query("delete from photo where id = $1", [photoId])).affectedRows).toBe(1);
    });
  });

  it("owners cannot add photos", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await become(tx, claimsFor("owner1"));
        await tx.query(
          "insert into photo (tenant_id, property_id, inspection_id, storage_path, content_type, size_bytes) values ($1, $2, $3, 'x', 'image/jpeg', 1)",
          [tenantA, properties.p1.id, inspectionId],
        );
      }),
    ).rejects.toThrow();
  });

  it("a photo or room entry belongs to the inspection's property", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await tx.query(
          "insert into photo (tenant_id, property_id, inspection_id, storage_path, content_type, size_bytes) values ($1, $2, $3, 'y', 'image/jpeg', 1)",
          [tenantA, properties.p2.id, inspectionId],
        );
      }),
    ).rejects.toThrow(/foreign key/);
    await expect(
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await tx.query(
          "insert into photo (tenant_id, property_id, inspection_id, room_id, storage_path, content_type, size_bytes) values ($1, $2, $3, $4, 'z', 'image/jpeg', 1)",
          [tenantA, properties.p1.id, inspectionId, rooms.r2Living.id],
        );
      }),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("completing the inspection", () => {
  it("needs the inspection date", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await tx.query("update inspection set inspected_on = null where id = $1", [inspectionId]);
        await complete(tx, inspectionId);
      }),
    ).rejects.toThrow(/inspection_completed_has_date/);
  });

  it("records when and by whom, and copies every active room into the record", async () => {
    await asOwner(pg, async (tx) => {
      const { inspectionId } = await draft(tx);
      await complete(tx, inspectionId);
      const [inspection] = await rows<{ completed_by: string; completed_at: string | null }>(
        tx,
        "select completed_by, completed_at from inspection where id = $1",
        [inspectionId],
      );
      expect(inspection).toMatchObject({ completed_by: people.dispatcherA.id });
      expect(inspection!.completed_at).not.toBeNull();
      const entries = await rows<{ room_name: string; condition: string | null }>(
        tx,
        "select room_name, condition from inspection_room where inspection_id = $1 order by room_name",
        [inspectionId],
      );
      expect(entries).toEqual([
        { room_name: "Kotlovnica", condition: null },
        { room_name: "Kuhinja", condition: "attention" },
      ]);
    });
  });

  it("is audited with the actor (rule 7)", async () => {
    await asOwner(pg, async (tx) => {
      const { inspectionId } = await draft(tx);
      await complete(tx, inspectionId);
      const audited = await rows<{ actor_id: string; old_values: unknown; new_values: unknown }>(
        tx,
        "select actor_id, old_values, new_values from audit_log where object_type = 'inspection' and object_id = $1 and action = 'update'",
        [inspectionId],
      );
      expect(audited).toEqual([
        {
          actor_id: people.dispatcherA.id,
          old_values: { status: "draft" },
          new_values: { status: "completed" },
        },
      ]);
    });
  });

  it("cannot be done by owners", async () => {
    await asOwner(pg, async (tx) => {
      const { inspectionId } = await draft(tx);
      await become(tx, claimsFor("owner1"));
      const res = await tx.query("update inspection set status = 'completed' where id = $1", [
        inspectionId,
      ]);
      expect(res.affectedRows).toBe(0);
    });
  });

  it("makes the inspection, its rooms and photos visible to the owner and members", async () => {
    for (const person of ["owner1", "member1"] as const) {
      const seen = await asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await complete(tx, inspectionId);
        await become(tx, claimsFor(person));
        return {
          inspections: (await rows(tx, "select id from inspection")).length,
          entries: (await rows(tx, "select id from inspection_room")).length,
          photos: (await rows(tx, "select id from photo")).length,
        };
      });
      expect(seen).toEqual({ inspections: 1, entries: 2, photos: 1 });
    }
    const other = await asOwner(pg, async (tx) => {
      const { inspectionId } = await draft(tx);
      await complete(tx, inspectionId);
      await become(tx, claimsFor("owner2"));
      return (await rows(tx, "select id from inspection")).length;
    });
    expect(other).toBe(0);
  });
});

describe("a completed inspection is locked", () => {
  const changes = (ids: { inspectionId: string; entryId: string; photoId: string }) =>
    [
      ["update inspection set risks = 'changed' where id = $1", ids.inspectionId],
      ["update inspection set status = 'draft' where id = $1", ids.inspectionId],
      ["delete from inspection where id = $1", ids.inspectionId],
      ["update inspection_room set note = 'changed' where id = $1", ids.entryId],
      ["delete from inspection_room where id = $1", ids.entryId],
      ["update photo set taken_at = now() where id = $1", ids.photoId],
      ["delete from photo where id = $1", ids.photoId],
    ] as const;

  for (const actor of ["office", "service role", "table owner"] as const) {
    it(`for ${actor}: no change or deletion of the inspection, its rooms or photos`, async () => {
      for (let i = 0; i < 7; i++) {
        await expect(
          asOwner(pg, async (tx) => {
            const ids = await draft(tx);
            await complete(tx, ids.inspectionId);
            if (actor === "office") await become(tx, claimsFor("adminA"));
            if (actor === "service role") await becomeService(tx);
            const [sql, id] = changes(ids)[i]!;
            const res = await tx.query(sql, [id]);
            if ((res.affectedRows ?? 0) === 0) throw new Error("nothing changed");
          }),
          // Office staff have no grant for some of these; either way nothing changes.
        ).rejects.toThrow(
          actor === "office" ? /completed inspection cannot be changed|permission denied/ : locked,
        );
      }
    });
  }

  it("no photos or room entries can be added afterwards", async () => {
    for (const sql of [
      "insert into photo (tenant_id, property_id, inspection_id, storage_path, content_type, size_bytes) values ($1, $2, $3, 'late', 'image/jpeg', 1)",
      "insert into inspection_room (tenant_id, property_id, inspection_id, room_id) values ($1, $2, $3, $4)",
    ]) {
      await expect(
        asOwner(pg, async (tx) => {
          const { inspectionId } = await draft(tx);
          await tx.query("delete from inspection_room where inspection_id = $1", [inspectionId]);
          await complete(tx, inspectionId);
          await becomeService(tx);
          const params = sql.includes("$4")
            ? [tenantA, properties.p1.id, inspectionId, rooms.r1Kitchen.id]
            : [tenantA, properties.p1.id, inspectionId];
          await tx.query(sql, params);
        }),
      ).rejects.toThrow(locked);
    }
  });

  it("renaming a room later does not change the locked record", async () => {
    await asOwner(pg, async (tx) => {
      const { inspectionId } = await draft(tx);
      await complete(tx, inspectionId);
      await become(tx, claimsFor("dispatcherA"));
      await tx.query("update room set name = 'Nova kuhinja' where id = $1", [rooms.r1Kitchen.id]);
      const names = await rows<{ room_name: string }>(
        tx,
        "select room_name from inspection_room where inspection_id = $1 order by room_name",
        [inspectionId],
      );
      expect(names.map((n) => n.room_name)).toEqual(["Kotlovnica", "Kuhinja"]);
    });
  });
});

describe("addendum to a completed inspection", () => {
  const addAs = async (
    tx: Transaction,
    person: Person,
    inspectionId: string,
    author = people[person].id,
  ) => {
    await become(tx, claimsFor(person));
    return tx.query(
      "insert into inspection_addendum (tenant_id, property_id, inspection_id, text, author_id) values ($1, $2, $3, 'Brojilo zamijenjeno', $4)",
      [tenantA, properties.p1.id, inspectionId, author],
    );
  };

  it("an admin adds one; the original stays unchanged", async () => {
    await asOwner(pg, async (tx) => {
      const { inspectionId } = await draft(tx);
      await complete(tx, inspectionId);
      await addAs(tx, "adminA", inspectionId);
      await tx.exec("reset role");
      const [row] = await rows<{ risks: string | null; status: string }>(
        tx,
        "select risks, status from inspection where id = $1",
        [inspectionId],
      );
      expect(row).toEqual({ risks: null, status: "completed" });
    });
  });

  it("dispatchers, owners and admins without two-factor login cannot add one", async () => {
    for (const [person, aal] of [
      ["dispatcherA", undefined],
      ["owner1", undefined],
      ["adminA", "aal1"],
    ] as const) {
      await expect(
        asOwner(pg, async (tx) => {
          const { inspectionId } = await draft(tx);
          await complete(tx, inspectionId);
          await become(tx, claimsFor(person, aal));
          await tx.query(
            "insert into inspection_addendum (tenant_id, property_id, inspection_id, text, author_id) values ($1, $2, $3, 'x', $4)",
            [tenantA, properties.p1.id, inspectionId, people[person].id],
          );
        }),
      ).rejects.toThrow(/row-level security|permission denied/);
    }
  });

  it("only below a completed inspection, and only in the admin's own name", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await addAs(tx, "adminA", inspectionId);
      }),
    ).rejects.toThrow(/only to a completed inspection/);
    await expect(
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await complete(tx, inspectionId);
        await addAs(tx, "adminA", inspectionId, people.dispatcherA.id);
      }),
    ).rejects.toThrow(/row-level security/);
  });

  it("can never be changed or deleted, not even by the service role or the table owner", async () => {
    for (const actor of ["service role", "table owner"] as const) {
      for (const sql of [
        "update inspection_addendum set text = 'x'",
        "delete from inspection_addendum",
      ]) {
        await expect(
          asOwner(pg, async (tx) => {
            const { inspectionId } = await draft(tx);
            await complete(tx, inspectionId);
            await addAs(tx, "adminA", inspectionId);
            if (actor === "service role") await becomeService(tx);
            else await tx.exec("reset role");
            await tx.query(sql);
          }),
        ).rejects.toThrow(
          // The service role has no UPDATE/DELETE grant at all; the trigger stops the owner.
          actor === "service role"
            ? /permission denied|addendum cannot be changed/
            : /addendum cannot be changed/,
        );
      }
    }
  });

  it("is visible to office staff and to the property's owners, not to others", async () => {
    const seen = (person: Person) =>
      asOwner(pg, async (tx) => {
        const { inspectionId } = await draft(tx);
        await complete(tx, inspectionId);
        await addAs(tx, "adminA", inspectionId);
        await become(tx, claimsFor(person));
        return (await rows(tx, "select id from inspection_addendum")).length;
      });
    expect(await seen("dispatcherA")).toBe(1);
    expect(await seen("owner1")).toBe(1);
    expect(await seen("owner2")).toBe(0);
    expect(await seen("technicianA")).toBe(0);
  });
});
