import type { PGlite, Transaction } from "@electric-sql/pglite";
import { meterWarning } from "@pcp/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  meters,
  people,
  properties,
  reportItems,
  reportOrders,
  rooms,
  seed,
  seedCatalog,
  seedProperties,
  seedReports,
  seedWorkOrders,
  technicians,
  tenantA,
  tenantB,
  workOrders,
} from "./fixtures";
import { asOwner, become, createTestDb, rows, type Claims } from "./harness";

// Field app PR 2, visit execution (migration 0028): photos carry the position they were taken
// at (FA-22); the app links a photo to its answer by item and room, which the database checks
// against the order's checklist copy and property; the order detail shows each meter's last two
// readings, so the app can warn about unusual consumption at once (FA-26), with the same rule
// as app.meter_warning.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
  await seedWorkOrders(pg);
  await seedReports(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const wo3 = reportOrders.wo3.id;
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

/** wo3 started by its technician, with the per-room item answered in the kitchen and the photo item. */
async function startedWithAnswers(tx: Transaction) {
  await become(tx, claimsFor("technicianA"));
  await tx.query("select public.start_work_order($1)", [wo3]);
  await tx.query("select public.save_checklist_answers($1, $2)", [
    wo3,
    JSON.stringify([
      { itemId: reportItems.perRoom, roomId: rooms.r1Kitchen.id, result: "issue", note: "Vlaga" },
      { itemId: reportItems.photo, roomId: null, result: "ok" },
    ]),
  ]);
}

const photoAnswer = (tx: Transaction, itemId: string, roomId: string | null, order = wo3) =>
  one<{ id: string }>(tx, "select public.work_order_photo_answer($1, $2, $3) as id", [
    order,
    itemId,
    roomId,
  ]);

let photoCounter = 0;
const insertPhoto = (
  tx: Transaction,
  values: { latitude?: number | null; longitude?: number | null; answerId?: string | null },
) => {
  photoCounter += 1;
  return tx.query(
    "insert into photo (tenant_id, property_id, work_order_id, answer_id, storage_path, content_type, size_bytes, latitude, longitude) values ($1, $2, $3, $4, $5, 'image/jpeg', 1000, $6, $7)",
    [
      tenantA,
      properties.p1.id,
      wo3,
      values.answerId ?? null,
      `visit/${photoCounter}.jpg`,
      values.latitude ?? null,
      values.longitude ?? null,
    ],
  );
};

describe("photo position (FA-22)", () => {
  it("a photo keeps where it was taken; both coordinates or neither, within range", async () => {
    const outcomes = await asOwner(pg, async (tx) => {
      await startedWithAnswers(tx);
      const results: Record<string, string> = {};
      const cases: [string, number | null, number | null][] = [
        ["both", 45.1449, 17.2546],
        ["neither", null, null],
        ["edges", -90, 180],
        ["latitude only", 45.1, null],
        ["longitude only", null, 17.2],
        ["latitude too large", 90.5, 17.2],
        ["longitude too small", 45.1, -180.5],
      ];
      for (const [name, latitude, longitude] of cases) {
        results[name] = await attempt(tx, () => insertPhoto(tx, { latitude, longitude }));
      }
      await tx.exec("reset role");
      const saved = await rows<{ latitude: string; longitude: string }>(
        tx,
        "select latitude::text, longitude::text from photo where work_order_id = $1 and latitude is not null order by latitude desc",
        [wo3],
      );
      return { results, saved };
    });
    expect(outcomes.results).toEqual({
      both: "ok",
      neither: "ok",
      edges: "ok",
      "latitude only": expect.stringMatching(/photo_position/),
      "longitude only": expect.stringMatching(/photo_position/),
      "latitude too large": expect.stringMatching(/photo_position|numeric field overflow/),
      "longitude too small": expect.stringMatching(/photo_position/),
    });
    expect(outcomes.saved).toEqual([
      { latitude: "45.144900", longitude: "17.254600" },
      { latitude: "-90.000000", longitude: "180.000000" },
    ]);
  });
});

describe("a photo's answer, found by item and room", () => {
  it("returns the answer of the order's item in that room, or of an item asked once", async () => {
    const found = await asOwner(pg, async (tx) => {
      await startedWithAnswers(tx);
      const perRoom = (await photoAnswer(tx, reportItems.perRoom, rooms.r1Kitchen.id)).id;
      const once = (await photoAnswer(tx, reportItems.photo, null)).id;
      const expected = await rows<{ id: string; item_id: string }>(
        tx,
        "select id, item_id from checklist_answer where work_order_id = $1 order by item_id",
        [wo3],
      );
      return { perRoom, once, expected };
    });
    expect(found.perRoom).toBe(found.expected.find((a) => a.item_id === reportItems.perRoom)!.id);
    expect(found.once).toBe(found.expected.find((a) => a.item_id === reportItems.photo)!.id);
  });

  it("refuses an item that is not on the order's checklist copy", async () => {
    const results = await asOwner(pg, async (tx) => {
      await startedWithAnswers(tx);
      return {
        // An item of another template (a real item id, just not this order's).
        otherTemplate: await attempt(tx, () =>
          photoAnswer(tx, "00000000-0000-4000-8000-000000000224", rooms.r1Kitchen.id),
        ),
        unknown: await attempt(tx, () =>
          photoAnswer(tx, "00000000-0000-4000-8000-0000000009c1", null),
        ),
      };
    });
    expect(results).toEqual({
      otherTemplate: expect.stringMatching(/The item is not on this work order's checklist/),
      unknown: expect.stringMatching(/The item is not on this work order's checklist/),
    });
  });

  it("refuses a room of another property, of another tenant, or a removed room", async () => {
    const results = await asOwner(pg, async (tx) => {
      // technicianA also has an open order on p2, so p2's rooms are visible to them: the
      // property check, not RLS, must refuse them.
      await tx.query(
        "update work_order set technician_id = $1, window_from = '2030-01-11T07:00:00Z', window_to = '2030-01-11T09:00:00Z' where id = $2",
        [people.technicianA.id, workOrders.wo2.id],
      );
      await startedWithAnswers(tx);
      const visible = await rows(tx, "select id from room where id = $1", [rooms.r2Living.id]);
      expect(visible).toHaveLength(1);
      const otherProperty = await attempt(tx, () =>
        photoAnswer(tx, reportItems.perRoom, rooms.r2Living.id),
      );
      const otherTenant = await attempt(tx, () =>
        photoAnswer(tx, reportItems.perRoom, rooms.rBHall.id),
      );
      await tx.exec("reset role");
      await tx.query("update room set deleted_at = now() where id = $1", [rooms.r1Boiler.id]);
      await become(tx, claimsFor("technicianA"));
      const removed = await attempt(tx, () =>
        photoAnswer(tx, reportItems.perRoom, rooms.r1Boiler.id),
      );
      return { otherProperty, otherTenant, removed };
    });
    expect(results).toEqual({
      otherProperty: expect.stringMatching(/The room is not part of this property/),
      otherTenant: expect.stringMatching(/The room is not part of this property/),
      removed: expect.stringMatching(/The room is not part of this property/),
    });
  });

  it("a per-room item needs a room; an item asked once takes none", async () => {
    const results = await asOwner(pg, async (tx) => {
      await startedWithAnswers(tx);
      return {
        perRoomWithout: await attempt(tx, () => photoAnswer(tx, reportItems.perRoom, null)),
        onceWithRoom: await attempt(tx, () =>
          photoAnswer(tx, reportItems.photo, rooms.r1Kitchen.id),
        ),
      };
    });
    expect(results).toEqual({
      perRoomWithout: expect.stringMatching(/This checklist item is answered per room/),
      onceWithRoom: expect.stringMatching(/This checklist item is not answered per room/),
    });
  });

  it("the answer must be saved first", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedWithAnswers(tx);
      return attempt(tx, () => photoAnswer(tx, reportItems.perRoom, rooms.r1Boiler.id));
    });
    expect(result).toMatch(/Answer the item before adding its photo/);
  });

  it("another technician, another tenant's technician or a one-factor session finds no order", async () => {
    const results = await asOwner(pg, async (tx) => {
      await startedWithAnswers(tx);
      const out: string[] = [];
      for (const claims of [technician2, technicianB, claimsFor("technicianA", "aal1")]) {
        await become(tx, claims);
        out.push(await attempt(tx, () => photoAnswer(tx, reportItems.photo, null)));
      }
      return out;
    });
    expect(results).toEqual([
      expect.stringMatching(/Work order not found/),
      expect.stringMatching(/Work order not found/),
      expect.stringMatching(/Work order not found/),
    ]);
  });
});

type History = { meter_id: string; value: string; read_at: string };

const history = (who: Claims, prepare: (tx: Transaction) => Promise<unknown> = async () => {}) =>
  asOwner(pg, async (tx) => {
    await prepare(tx);
    await become(tx, who);
    return rows<History>(
      tx,
      "select meter_id, value::text, to_char(read_at at time zone 'UTC', 'YYYY-MM-DD') as read_at from public.work_order_meter_history($1)",
      [wo3],
    );
  });

const water = (value: string, at: string) => ({
  meter_id: meters.m1Water.id,
  value,
  read_at: at,
});

describe("each meter's last two readings (FA-26)", () => {
  it("the technician of the open order gets the last two readings of the property's meters, newest first", async () => {
    expect(await history(claimsFor("technicianA"))).toEqual([
      water("110.000", "2029-12-10"),
      water("100.000", "2029-11-10"),
    ]);
  });

  it("at most two per meter; removed readings and this order's own readings are left out", async () => {
    const seen = await history(claimsFor("technicianA"), async (tx) => {
      await tx.exec("set local session_replication_role = replica");
      await tx.query(
        "insert into meter_reading (tenant_id, property_id, work_order_id, meter_id, value, read_at, deleted_at) values ($1, $2, gen_random_uuid(), $3, 90, '2029-10-10T08:00:00Z', null), ($1, $2, gen_random_uuid(), $3, 120, '2029-12-20T08:00:00Z', now())",
        [tenantA, properties.p1.id, meters.m1Water.id],
      );
      await tx.exec("set local session_replication_role = origin");
      await become(tx, claimsFor("technicianA"));
      await tx.query("select public.start_work_order($1)", [wo3]);
      await tx.query("select public.save_meter_readings($1, $2)", [
        wo3,
        JSON.stringify([
          {
            id: "00000000-0000-4000-8000-0000000009c2",
            meterId: meters.m1Water.id,
            value: 115,
            readAt: "2030-01-10T08:00:00Z",
          },
        ]),
      ]);
      await tx.exec("reset role");
    });
    expect(seen).toEqual([water("110.000", "2029-12-10"), water("100.000", "2029-11-10")]);
  });

  it("removed or inactive meters and readings of another tenant are left out", async () => {
    const seen = await history(claimsFor("technicianA"), async (tx) => {
      await tx.query("update meter set active = false where id = $1", [meters.m1Water.id]);
      await tx.exec("set local session_replication_role = replica");
      // A data bug: tenant B's reading on p1's power meter.
      await tx.query(
        "insert into meter_reading (tenant_id, property_id, work_order_id, meter_id, value, read_at) values ($1, $2, gen_random_uuid(), $3, 5, '2029-12-01T08:00:00Z')",
        [tenantB, properties.p1.id, meters.m1Power.id],
      );
      await tx.exec("set local session_replication_role = origin");
    });
    expect(seen).toEqual([]);
    const removedMeter = await history(claimsFor("technicianA"), (tx) =>
      tx.query("update meter set deleted_at = now() where id = $1", [meters.m1Water.id]),
    );
    expect(removedMeter).toEqual([]);
  });

  it("nothing for another technician, another tenant, a one-factor session or office staff", async () => {
    for (const claims of [
      technician2,
      technicianB,
      claimsFor("technicianA", "aal1"),
      claimsFor("dispatcherA"),
      claimsFor("owner1"),
    ]) {
      expect(await history(claims), JSON.stringify(claims)).toEqual([]);
    }
  });

  it("nothing once the order is completed, cancelled or removed", async () => {
    for (const prepare of [
      (tx: Transaction) =>
        tx.query("update work_order set status = 'completed' where id = $1", [wo3]),
      (tx: Transaction) =>
        tx.query("update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1", [
          wo3,
        ]),
      (tx: Transaction) =>
        tx.query("update work_order set deleted_at = now() where id = $1", [wo3]),
    ]) {
      const seen = await history(claimsFor("technicianA"), async (tx) => {
        await tx.exec("set local session_replication_role = replica");
        await prepare(tx);
        await tx.exec("set local session_replication_role = origin");
      });
      expect(seen).toEqual([]);
    }
  });
});

describe("the app's meter warning matches app.meter_warning", () => {
  type Case = [name: string, value: number, at: string, history: [number, string][]];
  const t = (day: number) => new Date(Date.UTC(2030, 0, 1) + day * 86_400_000).toISOString();
  const cases: Case[] = [
    ["no history", 5, t(30), []],
    ["one earlier reading, lower now", 4, t(30), [[5, t(0)]]],
    ["one earlier reading, higher now", 9, t(30), [[5, t(0)]]],
    [
      "same value as before",
      5,
      t(60),
      [
        [5, t(30)],
        [4, t(0)],
      ],
    ],
    [
      "normal use",
      30,
      t(60),
      [
        [20, t(30)],
        [10, t(0)],
      ],
    ],
    [
      "twice the use",
      40,
      t(60),
      [
        [20, t(30)],
        [10, t(0)],
      ],
    ],
    [
      "exactly three times the use",
      50,
      t(60),
      [
        [20, t(30)],
        [10, t(0)],
      ],
    ],
    [
      "just over three times",
      50.001,
      t(60),
      [
        [20, t(30)],
        [10, t(0)],
      ],
    ],
    [
      "four times the use",
      60,
      t(60),
      [
        [20, t(30)],
        [10, t(0)],
      ],
    ],
    [
      "exactly three times with thirds",
      21,
      t(45),
      [
        [11, t(15)],
        [10, t(0)],
      ],
    ],
    [
      "use after a period without use",
      20.001,
      t(60),
      [
        [20, t(30)],
        [20, t(0)],
      ],
    ],
    [
      "still no use",
      20,
      t(60),
      [
        [20, t(30)],
        [20, t(0)],
      ],
    ],
    [
      "decimals",
      1234.567,
      t(31),
      [
        [1200.125, t(17)],
        [1190.001, t(3)],
      ],
    ],
    [
      "uneven gaps",
      130,
      t(10),
      [
        [110, t(5)],
        [100, t(-40)],
      ],
    ],
    [
      "a later reading is ignored",
      30,
      t(60),
      [
        [20, t(30)],
        [10, t(0)],
        [500, t(90)],
      ],
    ],
    [
      "only the latest two earlier readings count",
      31,
      t(90),
      [
        [30, t(60)],
        [20, t(30)],
        [0, t(0)],
      ],
    ],
    [
      "large values",
      99_999_999.999,
      t(400),
      [
        [99_999_000, t(200)],
        [99_998_999.5, t(0)],
      ],
    ],
  ];

  it.each(cases)("%s", async (_name, value, at, earlier) => {
    const fromDb = await asOwner(pg, async (tx) => {
      const [meter] = await rows<{ id: string }>(
        tx,
        "insert into meter (tenant_id, property_id, meter_type, label, unit) values ($1, $2, 'water', 'Parity', 'm3') returning id",
        [tenantA, properties.p1.id],
      );
      // History straight into the table (one reading per meter and order, so each its own order).
      await tx.exec("set local session_replication_role = replica");
      for (const [v, when] of earlier) {
        await tx.query(
          "insert into meter_reading (tenant_id, property_id, work_order_id, meter_id, value, read_at) values ($1, $2, gen_random_uuid(), $3, $4, $5)",
          [tenantA, properties.p1.id, meter!.id, v, when],
        );
      }
      await tx.exec("set local session_replication_role = origin");
      return (
        await one<{ w: string | null }>(tx, "select app.meter_warning($1, $2, $3, null) as w", [
          meter!.id,
          value,
          at,
        ])
      ).w;
    });
    const fromApp = meterWarning(
      value,
      at,
      earlier.map(([v, when]) => ({ value: v, readAt: when })),
    );
    expect(fromApp).toBe(fromDb);
  });
});
