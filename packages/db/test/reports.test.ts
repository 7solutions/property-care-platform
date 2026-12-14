import type { PGlite, Transaction } from "@electric-sql/pglite";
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
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, createTestDb, rows } from "./harness";

const becomeService = (tx: Transaction) => tx.exec("set local role service_role");

// Visit reports (docs/fsd.md §4.1 steps 4–6, §5 E AP-44/AP-45, §6 MA-20–22, §8; decisions of
// 2026-12-07): answers, meters and photos while in progress; submit checks completeness and
// turns open issues into proposed interventions; the office reviews and publishes; owners read
// published reports only through the owner_report views, never the work order itself.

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
const one = async <T>(tx: Transaction, sql: string, params: unknown[] = []) =>
  (await rows<T>(tx, sql, params))[0]!;

const start = async (
  tx: Transaction,
  id = wo3,
  performedBy: string | null = people.technicianA.id,
) =>
  (await one<{ s: string }>(tx, "select public.start_work_order($1, $2) as s", [id, performedBy]))
    .s;

type Answer = {
  itemId: string;
  roomId?: string | null;
  result: "ok" | "issue" | "not_possible";
  note?: string;
  urgency?: string;
  resolvedOnSite?: boolean;
};
const saveAnswers = async (tx: Transaction, answers: Answer[], id = wo3) =>
  (
    await one<{ n: number }>(tx, "select public.save_checklist_answers($1, $2) as n", [
      id,
      JSON.stringify(answers.map((a) => ({ roomId: null, ...a }))),
    ])
  ).n;

const submit = async (tx: Transaction, minutes = 45, id = wo3) =>
  (await one<{ s: string }>(tx, "select public.submit_work_order($1, $2) as s", [id, minutes])).s;

type Reading = { id: string; meterId: string; value: number; photoId?: string | null };
const readingIds = { water: "00000000-0000-4000-8000-000000000905" };
/** Readings as the API saves them (the reading time defaults to now). */
const saveMeterReadings = async (tx: Transaction, readings: Reading[], id = wo3) =>
  tx.query("select public.save_meter_readings($1, $2)", [
    id,
    JSON.stringify(readings.map((r) => ({ photoId: null, ...r }))),
  ]);

const publish = async (tx: Transaction, note: string | null = null, id = wo3) =>
  (await one<{ s: string }>(tx, "select public.publish_work_order_report($1, $2) as s", [id, note]))
    .s;

const answerId = async (tx: Transaction, itemId: string, roomId: string | null = null) =>
  (
    await one<{ id: string }>(
      tx,
      "select id from checklist_answer where work_order_id = $1 and item_id = $2 and room_id is not distinct from $3",
      [wo3, itemId, roomId],
    )
  ).id;

let photoCounter = 0;
const addPhoto = async (
  tx: Transaction,
  values: { answerId?: string | null; roomId?: string | null; workOrderId?: string } = {},
) => {
  photoCounter += 1;
  return one<{ id: string; room_id: string | null }>(
    tx,
    "insert into photo (tenant_id, property_id, work_order_id, answer_id, room_id, storage_path, content_type, size_bytes) values ($1, $2, $3, $4, $5, $6, 'image/jpeg', 1000) returning id, room_id",
    [
      tenantA,
      properties.p1.id,
      values.workOrderId ?? wo3,
      values.answerId ?? null,
      values.roomId ?? null,
      `test/${photoCounter}.jpg`,
    ],
  );
};

/** A complete report: both rooms checked, the facade photographed. */
const okAnswers = (overrides: Partial<Record<"kitchen" | "boiler" | "photo", Answer>> = {}) => [
  overrides.kitchen ?? { itemId: reportItems.perRoom, roomId: rooms.r1Kitchen.id, result: "ok" },
  overrides.boiler ?? { itemId: reportItems.perRoom, roomId: rooms.r1Boiler.id, result: "ok" },
  overrides.photo ?? { itemId: reportItems.photo, result: "ok" },
];

/** Start as the dispatcher, answer, add the required photo: ready to submit. */
async function readyReport(tx: Transaction, answers = okAnswers()) {
  await become(tx, claimsFor("dispatcherA"));
  await start(tx);
  await saveAnswers(tx, answers);
  await addPhoto(tx, { answerId: await answerId(tx, reportItems.photo) });
}

const status = async (tx: Transaction, id = wo3) => {
  await tx.exec("reset role");
  return one<{
    status: string;
    published_at: string | null;
    published_by: string | null;
    owner_note: string | null;
  }>(tx, "select status, published_at, published_by, owner_note from work_order where id = $1", [
    id,
  ]);
};

const autoPublish = (tx: Transaction, on: boolean) =>
  tx.query(
    "update tenant set settings = jsonb_build_object('autoPublishCleanReports', $2::boolean) where id = $1",
    [tenantA, on],
  );

describe("starting the report (scheduled → in progress)", () => {
  it("office staff start entry for the technician who did the visit", async () => {
    const row = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      const first = await start(tx);
      const second = await start(tx);
      await tx.exec("reset role");
      const order = await one<Record<string, unknown>>(
        tx,
        "select status, performed_by, entered_by, entered_via, started_at is not null as started from work_order where id = $1",
        [wo3],
      );
      return { first, second, order };
    });
    expect(row.first).toBe("in_progress");
    expect(row.second).toBe("in_progress");
    expect(row.order).toEqual({
      status: "in_progress",
      performed_by: people.technicianA.id,
      entered_by: people.dispatcherA.id,
      entered_via: "portal",
      started: true,
    });
  });

  it("the performer must be an active technician of the tenant", async () => {
    for (const performer of [
      people.dispatcherA.id,
      technicians.technicianB.id,
      technicians.retired.id,
    ]) {
      await expect(
        asUser(pg, claimsFor("dispatcherA"), (tx) => start(tx, wo3, performer)),
      ).rejects.toThrow(/The technician must be an active technician of this tenant/);
    }
  });

  it("only scheduled orders start", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) => start(tx, workOrders.wo2.id)),
    ).rejects.toThrow(/Only a scheduled work order can be started/);
  });

  it("owners, other tenants and aal1 sessions find no order (technicians: see below)", async () => {
    for (const [person, aal] of [
      ["owner1", undefined],
      ["adminB", undefined],
      ["technicianA", "aal1"],
      ["dispatcherA", "aal1"],
    ] as [Person, "aal1" | undefined][]) {
      await expect(
        asUser(pg, claimsFor(person, aal), (tx) => start(tx)),
        person,
      ).rejects.toThrow(/Work order not found/);
    }
  });
});

describe("checklist answers", () => {
  it("are saved while in progress; saving the same batch again changes nothing", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await start(tx);
      const first = await saveAnswers(tx, okAnswers());
      const second = await saveAnswers(tx, okAnswers());
      await saveAnswers(tx, [
        { itemId: reportItems.photo, result: "issue", note: "Pukotina", urgency: "high" },
      ]);
      await tx.exec("reset role");
      const all = await rows<{ result: string; note: string | null; urgency: string | null }>(
        tx,
        "select result, note, urgency from checklist_answer where work_order_id = $1 order by item_id, room_id",
        [wo3],
      );
      return { first, second, all };
    });
    expect(result.first).toBe(3);
    expect(result.second).toBe(3);
    expect(result.all).toHaveLength(3);
    expect(result.all).toContainEqual({ result: "issue", note: "Pukotina", urgency: "high" });
  });

  it("urgency and resolved on site are kept for issues only", async () => {
    const stored = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await start(tx);
      await saveAnswers(tx, [
        { itemId: reportItems.photo, result: "ok", urgency: "high", resolvedOnSite: true },
      ]);
      await tx.exec("reset role");
      return rows(
        tx,
        "select urgency, resolved_on_site from checklist_answer where work_order_id = $1",
        [wo3],
      );
    });
    expect(stored).toEqual([{ urgency: null, resolved_on_site: false }]);
  });

  it("direct writes, past the report functions, are locked to an order in progress too", async () => {
    const insert = (tx: Transaction) =>
      tx.query(
        "insert into checklist_answer (tenant_id, work_order_id, property_id, item_id, result) values ($1, $2, $3, $4, 'ok')",
        [tenantA, wo3, properties.p1.id, reportItems.photo],
      );
    const reading = (tx: Transaction) =>
      tx.query(
        "insert into meter_reading (tenant_id, work_order_id, property_id, meter_id, value) values ($1, $2, $3, $4, 1)",
        [tenantA, wo3, properties.p1.id, meters.m1Power.id],
      );
    for (const write of [insert, reading]) {
      await expect(asUser(pg, claimsFor("dispatcherA"), write)).rejects.toThrow(
        /The work order is not in progress/,
      );
      await expect(
        asOwner(pg, async (tx) => {
          await readyReport(tx);
          await submit(tx);
          await write(tx);
        }),
      ).rejects.toThrow(/The work order is not in progress/);
    }
  });

  it("not before the order is started", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) => saveAnswers(tx, okAnswers())),
    ).rejects.toThrow(/The work order is not in progress/);
  });

  it("check item, room and note", async () => {
    const attempt = (answers: Answer[]) =>
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveAnswers(tx, answers);
      });
    await expect(attempt([{ itemId: reportItems.perRoom, result: "ok" }])).rejects.toThrow(
      /This checklist item is answered per room/,
    );
    await expect(
      attempt([{ itemId: reportItems.photo, roomId: rooms.r1Kitchen.id, result: "ok" }]),
    ).rejects.toThrow(/This checklist item is not answered per room/);
    await expect(
      attempt([{ itemId: reportItems.perRoom, roomId: rooms.r2Living.id, result: "ok" }]),
    ).rejects.toThrow(/foreign key|room/);
    await expect(attempt([{ itemId: properties.p2.id, result: "ok" }])).rejects.toThrow(
      /The item is not on this work order's checklist/,
    );
    await expect(attempt([{ itemId: reportItems.photo, result: "issue" }])).rejects.toThrow(
      /checklist_answer_issue_note/,
    );
  });

  it("owners and other tenants cannot write answers", async () => {
    for (const person of ["owner1", "adminB"] as const) {
      await expect(
        asOwner(pg, async (tx) => {
          await become(tx, claimsFor("dispatcherA"));
          await start(tx);
          await become(tx, claimsFor(person));
          await saveAnswers(tx, okAnswers());
        }),
        person,
      ).rejects.toThrow(/Work order not found|row-level security/);
    }
  });
});

describe("work order photos", () => {
  it("belong to a room or an answer of the same order; the answer's room is taken over", async () => {
    const photo = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await start(tx);
      await saveAnswers(tx, okAnswers());
      return addPhoto(tx, { answerId: await answerId(tx, reportItems.perRoom, rooms.r1Boiler.id) });
    });
    expect(photo.room_id).toBe(rooms.r1Boiler.id);
  });

  it("an answer of another work order is refused", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveAnswers(tx, okAnswers());
        const foreign = await answerId(tx, reportItems.photo);
        await tx.exec("reset role");
        await tx.query(
          "update work_order set status = 'in_progress', checklist_template_id = null where id = $1",
          [workOrders.wo1.id],
        );
        await become(tx, claimsFor("dispatcherA"));
        await addPhoto(tx, { answerId: foreign, workOrderId: workOrders.wo1.id });
      }),
    ).rejects.toThrow(/The answer belongs to another work order/);
  });

  it("logged-in users cannot remove a photo after submit; the service role can (cleanup)", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await submit(tx);
      let userError = "";
      await tx.query("savepoint s");
      try {
        await tx.query("delete from photo where work_order_id = $1", [wo3]);
      } catch (error) {
        userError = (error as Error).message;
      }
      await tx.query("rollback to savepoint s");
      await tx.exec("reset role");
      await becomeService(tx);
      const removed = await rows(tx, "delete from photo where work_order_id = $1 returning id", [
        wo3,
      ]);
      return { userError, removed: removed.length };
    });
    expect(result).toEqual({
      userError: expect.stringMatching(/The work order is not in progress/),
      removed: 1,
    });
  });

  it("only while the order is in progress, and an answer needs its work order", async () => {
    await expect(asUser(pg, claimsFor("dispatcherA"), (tx) => addPhoto(tx))).rejects.toThrow(
      /The work order is not in progress/,
    );
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveAnswers(tx, okAnswers());
        const answer = await answerId(tx, reportItems.photo);
        await tx.query(
          "insert into photo (tenant_id, property_id, inspection_id, answer_id, storage_path, content_type, size_bytes) values ($1, $2, null, $3, 'x/y.jpg', 'image/jpeg', 1)",
          [tenantA, properties.p1.id, answer],
        );
      }),
    ).rejects.toThrow(/photo_parent|photo_answer_needs_work_order/);
  });
});

describe("meters and readings (FA-26)", () => {
  it("office staff manage meters; owners and members read their own property's meters", async () => {
    const seen = (person: Person) =>
      asUser(pg, claimsFor(person), async (tx) =>
        (await rows<{ id: string }>(tx, "select id from meter order by id")).map((r) => r.id),
      );
    expect(await seen("owner1")).toEqual([meters.m1Power.id, meters.m1Water.id]);
    expect(await seen("member1")).toEqual([meters.m1Power.id, meters.m1Water.id]);
    expect(await seen("owner2")).toEqual([]);
    expect(await seen("adminB")).toEqual([meters.mBPower.id]);
    await expect(
      asUser(pg, claimsFor("owner1"), (tx) =>
        tx.query(
          "insert into meter (tenant_id, property_id, meter_type, label, unit) values ($1, $2, 'gas', 'Plin', 'm3')",
          [tenantA, properties.p1.id],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    const audited = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await tx.query("update meter set label = 'Struja NT', serial_number = 'SN-1' where id = $1", [
        meters.m1Power.id,
      ]);
      await tx.exec("reset role");
      return rows<{ actor_id: string; new_values: Record<string, unknown> }>(
        tx,
        "select actor_id, new_values from audit_log where object_type = 'meter' and object_id = $1 and action = 'update'",
        [meters.m1Power.id],
      );
    });
    expect(audited).toEqual([
      {
        actor_id: people.dispatcherA.id,
        new_values: { label: "Struja NT", serial_number: "SN-1" },
      },
    ]);
  });

  const reading = (value: number, id = "00000000-0000-4000-8000-000000000901") => ({
    id,
    meterId: meters.m1Water.id,
    value,
    readAt: "2030-01-10T08:00:00Z",
  });
  const saveReadings = async (tx: Transaction, readings: unknown[]) =>
    (
      await one<{ n: number }>(tx, "select public.save_meter_readings($1, $2) as n", [
        wo3,
        JSON.stringify(readings),
      ])
    ).n;
  const warningFor = (value: number) =>
    asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await start(tx);
      await saveReadings(tx, [reading(value)]);
      await tx.exec("reset role");
      return (
        await one<{ warning: string | null }>(
          tx,
          "select warning from meter_reading where work_order_id = $1",
          [wo3],
        )
      ).warning;
    });

  it("saving the same reading again without readAt keeps its time; a new value or an explicit readAt sets it", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await start(tx);
      const readAt = async () => {
        await tx.exec("reset role");
        const r = await one<{ t: string }>(
          tx,
          "select to_char(read_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as t from meter_reading where work_order_id = $1",
          [wo3],
        );
        await become(tx, claimsFor("dispatcherA"));
        return r.t;
      };
      const { readAt: _omit, ...withoutTime } = reading(120);
      await saveReadings(tx, [reading(120)]);
      await saveReadings(tx, [withoutTime]);
      const repeated = await readAt();
      await saveReadings(tx, [{ ...withoutTime, value: 121 }]);
      const changed = await readAt();
      await saveReadings(tx, [{ ...reading(121), readAt: "2030-01-11T09:30:00Z" }]);
      const explicit = await readAt();
      await tx.exec("reset role");
      const now = (
        await one<{ t: string }>(
          tx,
          "select to_char(now() at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as t",
        )
      ).t;
      return { repeated, changedIsNow: changed === now, explicit };
    });
    expect(result).toEqual({
      repeated: "2030-01-10 08:00",
      changedIsNow: true,
      explicit: "2030-01-11 09:30",
    });
  });

  it("warn per meter: lower than before, or more than 3× the previous daily use", async () => {
    expect(await warningFor(120)).toBeNull();
    expect(await warningFor(105)).toBe("decreased");
    expect(await warningFor(150)).toBe("unusual");
  });

  it("submit computes the warnings again: a reading entered meanwhile counts", async () => {
    const result = await asOwner(pg, async (tx) => {
      await autoPublish(tx, true);
      await readyReport(tx);
      // FA-26: a reading is sent with its meter photo.
      await saveReadings(tx, [{ ...reading(120), photoId: (await addPhoto(tx)).id }]);
      await tx.exec("reset role");
      await tx.query(
        "insert into meter_reading (tenant_id, property_id, work_order_id, meter_id, value, read_at) values ($1, $2, $3, $4, 125, '2030-01-05T08:00:00Z')",
        [tenantA, properties.p1.id, workOrders.wo1.id, meters.m1Water.id],
      );
      await become(tx, claimsFor("dispatcherA"));
      const submitted = await submit(tx);
      await tx.exec("reset role");
      const { warning } = await one<{ warning: string | null }>(
        tx,
        "select warning from meter_reading where work_order_id = $1",
        [wo3],
      );
      return { submitted, warning };
    });
    expect(result).toEqual({ submitted: "completed", warning: "decreased" });
  });

  it("the client's id makes a retry harmless; one reading per meter and visit", async () => {
    const count = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("dispatcherA"));
      await start(tx);
      await saveReadings(tx, [reading(120)]);
      await saveReadings(tx, [reading(121)]);
      await tx.exec("reset role");
      return rows<{ value: string }>(
        tx,
        "select value from meter_reading where work_order_id = $1",
        [wo3],
      );
    });
    expect(count).toEqual([{ value: "121.000" }]);
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveReadings(tx, [reading(120)]);
        await saveReadings(tx, [reading(122, "00000000-0000-4000-8000-000000000902")]);
      }),
    ).rejects.toThrow(/meter_reading_one_per_visit|duplicate key/);
  });

  it("an inactive meter or another property's meter is refused", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await tx.query("update meter set active = false where id = $1", [meters.m1Water.id]);
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveReadings(tx, [reading(120)]);
      }),
    ).rejects.toThrow(/The meter is not active/);
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveReadings(tx, [{ ...reading(1), meterId: meters.mBPower.id }]);
      }),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("submitting (in progress → completed)", () => {
  it("refuses an incomplete report: unanswered rooms or a missing required photo", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveAnswers(tx, okAnswers().slice(1));
        await addPhoto(tx, { answerId: await answerId(tx, reportItems.photo) });
        await submit(tx);
      }),
    ).rejects.toThrow(/The report is incomplete/);
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await saveAnswers(tx, okAnswers());
        await submit(tx);
      }),
    ).rejects.toThrow(/The report is incomplete/);
  });

  it("refuses a meter reading without its photo (FA-26), and lists it", async () => {
    const attempt = (photo: "none" | "deleted" | "other order") =>
      asOwner(pg, async (tx) => {
        await readyReport(tx);
        let photoId: string | null = null;
        if (photo === "deleted") {
          photoId = (await addPhoto(tx)).id;
        }
        await saveMeterReadings(tx, [
          { id: readingIds.water, meterId: meters.m1Water.id, value: 120, photoId },
        ]);
        if (photo === "deleted") {
          await tx.exec("reset role");
          await tx.query("set session_replication_role = replica");
          await tx.query("update photo set deleted_at = now() where id = $1", [photoId]);
          await tx.query("set session_replication_role = origin");
          await become(tx, claimsFor("dispatcherA"));
        }
        try {
          await submit(tx);
        } catch (error) {
          return {
            message: (error as Error).message,
            detail: (error as { detail?: string }).detail,
          };
        }
        return { message: "submitted", detail: undefined };
      });
    for (const photo of ["none", "deleted"] as const) {
      const { message, detail } = await attempt(photo);
      expect(message, photo).toMatch(/The report is incomplete/);
      expect(JSON.parse(detail!), photo).toEqual({
        missingAnswers: [],
        missingPhotos: [],
        missingMeterPhotos: [{ readingId: readingIds.water, meterId: meters.m1Water.id }],
      });
    }
  });

  it("a removed reading needs no photo", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await saveMeterReadings(tx, [
        { id: readingIds.water, meterId: meters.m1Water.id, value: 120 },
      ]);
      await tx.exec("reset role");
      await tx.query("set session_replication_role = replica");
      await tx.query("update meter_reading set deleted_at = now() where id = $1", [
        readingIds.water,
      ]);
      await tx.query("set session_replication_role = origin");
      await become(tx, claimsFor("dispatcherA"));
      return submit(tx);
    });
    expect(result).toBe("completed");
  });

  it("completes when every reading has its photo; a meter without a reading needs none", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      const photo = await addPhoto(tx);
      await saveMeterReadings(tx, [
        { id: readingIds.water, meterId: meters.m1Water.id, value: 120, photoId: photo.id },
      ]);
      return submit(tx);
    });
    expect(result).toBe("completed");
  });

  it("completes; submitting again returns the same state; answers are locked afterwards", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      const first = await submit(tx, 50);
      const second = await submit(tx, 50);
      let lockError = "";
      await tx.query("savepoint s");
      try {
        await saveAnswers(tx, okAnswers());
      } catch (error) {
        lockError = (error as Error).message;
      }
      await tx.query("rollback to savepoint s");
      await tx.exec("reset role");
      const order = await one<Record<string, unknown>>(
        tx,
        "select status, time_spent_minutes, finished_at is not null as finished from work_order where id = $1",
        [wo3],
      );
      return { first, second, lockError, order };
    });
    expect(result).toEqual({
      first: "completed",
      second: "completed",
      lockError: expect.stringMatching(/The work order is not in progress/),
      order: { status: "completed", time_spent_minutes: 50, finished: true },
    });
  });

  it("open issues become proposed interventions; issues resolved on site do not", async () => {
    const findings = await asOwner(pg, async (tx) => {
      await readyReport(
        tx,
        okAnswers({
          kitchen: {
            itemId: reportItems.perRoom,
            roomId: rooms.r1Kitchen.id,
            result: "issue",
            note: "Vlaga iza frižidera",
            urgency: "urgent",
          },
          boiler: {
            itemId: reportItems.perRoom,
            roomId: rooms.r1Boiler.id,
            result: "issue",
            note: "Zategnut ventil",
            resolvedOnSite: true,
          },
        }),
      );
      await submit(tx);
      await submit(tx);
      await tx.exec("reset role");
      return rows<Record<string, unknown>>(
        tx,
        "select type, status, origin, priority, parent_id, property_id, description from work_order where parent_id = $1",
        [wo3],
      );
    });
    expect(findings).toEqual([
      {
        type: "intervention",
        status: "draft",
        origin: "finding",
        priority: "urgent",
        parent_id: wo3,
        property_id: properties.p1.id,
        description: "Provjeriti vlagu (Kuhinja): Vlaga iza frižidera",
      },
    ]);
  });
});

describe("auto-publishing reports without findings (AP-45)", () => {
  const outcome = (on: boolean, answers = okAnswers(), water?: number) =>
    asOwner(pg, async (tx) => {
      await autoPublish(tx, on);
      await readyReport(tx, answers);
      if (water !== undefined) {
        await tx.query("select public.save_meter_readings($1, $2)", [
          wo3,
          JSON.stringify([
            {
              id: "00000000-0000-4000-8000-000000000903",
              meterId: meters.m1Water.id,
              value: water,
              photoId: (await addPhoto(tx)).id,
              readAt: "2030-01-10T08:00:00Z",
            },
          ]),
        ]);
      }
      await submit(tx);
      return status(tx);
    });

  it("off: the report waits for review", async () => {
    expect((await outcome(false)).status).toBe("completed");
  });

  it("on and clean: published at once, by nobody (the system)", async () => {
    const order = await outcome(true, okAnswers(), 120);
    expect(order).toMatchObject({ status: "reviewed", published_by: null });
    expect(order.published_at).not.toBeNull();
  });

  it("on, but kept for review: an issue resolved on site, a could-not-check item, a meter warning", async () => {
    const resolved = okAnswers({
      photo: {
        itemId: reportItems.photo,
        result: "issue",
        note: "Očišćen oluk",
        resolvedOnSite: true,
      },
    });
    const notPossible = okAnswers({
      boiler: {
        itemId: reportItems.perRoom,
        roomId: rooms.r1Boiler.id,
        result: "not_possible",
        note: "Zaključano",
      },
    });
    expect((await outcome(true, resolved)).status).toBe("completed");
    expect((await outcome(true, notPossible)).status).toBe("completed");
    expect((await outcome(true, okAnswers(), 150)).status).toBe("completed");
  });

  it("only admins change the setting, and the change is audited", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("select public.set_auto_publish_clean_reports(true)"),
      ),
    ).rejects.toThrow(/Only an admin can change tenant settings/);
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      await tx.query("select public.set_auto_publish_clean_reports(true)");
      await tx.exec("reset role");
      return {
        settings: (
          await one<{ settings: unknown }>(tx, "select settings from tenant where id = $1", [
            tenantA,
          ])
        ).settings,
        audit: await rows(
          tx,
          "select actor_id, old_values, new_values from audit_log where object_type = 'tenant' and object_id = $1",
          [tenantA],
        ),
      };
    });
    expect(result.settings).toEqual({ autoPublishCleanReports: true });
    expect(result.audit).toEqual([
      {
        actor_id: people.adminA.id,
        old_values: { autoPublishCleanReports: null },
        new_values: { autoPublishCleanReports: true },
      },
    ]);
  });
});

describe("review and publishing (completed → reviewed)", () => {
  it("office staff edit the owner note and publish; publishing again returns the same state", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await submit(tx);
      await tx.query("select public.save_report_note($1, $2)", [wo3, "Prvi nacrt"]);
      const first = await publish(tx, "Kuća je u redu.");
      const second = await publish(tx, "Drugi tekst");
      return { first, second, order: await status(tx) };
    });
    expect(result.first).toBe("reviewed");
    expect(result.second).toBe("reviewed");
    expect(result.order).toMatchObject({
      status: "reviewed",
      owner_note: "Kuća je u redu.",
      published_by: people.dispatcherA.id,
    });
  });

  it("saving the same note again changes nothing (no update, no audit row)", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await submit(tx);
      await tx.query("select public.save_report_note($1, $2)", [wo3, "Ista napomena"]);
      await tx.exec("reset role");
      // An UPDATE always writes a new row version (ctid), even inside one transaction.
      const first = await one<{ updated_at: string }>(
        tx,
        "select ctid::text as updated_at from work_order where id = $1",
        [wo3],
      );
      await become(tx, claimsFor("dispatcherA"));
      await tx.query("select public.save_report_note($1, $2)", [wo3, " Ista napomena "]);
      await tx.exec("reset role");
      const second = await one<{ updated_at: string }>(
        tx,
        "select ctid::text as updated_at from work_order where id = $1",
        [wo3],
      );
      const audits = await rows(
        tx,
        "select id from audit_log where object_id = $1 and action = 'update' and new_values ? 'owner_note'",
        [wo3],
      );
      return { same: first.updated_at === second.updated_at, audits: audits.length };
    });
    expect(result).toEqual({ same: true, audits: 1 });
  });

  it("not before submission, and the note is locked after publishing", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await become(tx, claimsFor("dispatcherA"));
        await start(tx);
        await publish(tx);
      }),
    ).rejects.toThrow(/Only a submitted report can be published/);
    await expect(
      asOwner(pg, async (tx) => {
        await readyReport(tx);
        await submit(tx);
        await publish(tx);
        await tx.query("select public.save_report_note($1, 'x')", [wo3]);
      }),
    ).rejects.toThrow(/The owner note can no longer be changed/);
  });

  it("report fields are never written directly, not even by an admin", async () => {
    for (const set of [
      "owner_note = 'x'",
      "published_at = now()",
      `performed_by = '${people.technicianA.id}'`,
      "entered_via = 'portal'",
    ]) {
      await expect(
        asUser(pg, claimsFor("adminA"), (tx) =>
          tx.query(`update work_order set ${set} where id = $1`, [wo3]),
        ),
        set,
      ).rejects.toThrow(/Report fields are set through the report steps/);
    }
  });

  it("status, publishing, the owner note and the performer are audited", async () => {
    const audit = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await submit(tx);
      await publish(tx, "Sve u redu.");
      await tx.exec("reset role");
      return rows<{ new_values: Record<string, unknown> }>(
        tx,
        "select new_values from audit_log where object_type = 'work_order' and object_id = $1 and action = 'update'",
        [wo3],
      );
    });
    const changes = audit.map((r) => r.new_values);
    expect(changes).toContainEqual(
      expect.objectContaining({ status: "in_progress", performed_by: people.technicianA.id }),
    );
    expect(changes).toContainEqual({ status: "completed" });
    expect(changes).toContainEqual(
      expect.objectContaining({ status: "reviewed", owner_note: "Sve u redu." }),
    );
  });
});

describe("returning a report for correction", () => {
  const reopen = async (tx: Transaction, reason: string) =>
    (await one<{ s: string }>(tx, "select public.reopen_work_order($1, $2) as s", [wo3, reason])).s;

  it("office staff reopen a submitted report with a reason; again returns the same state", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await submit(tx);
      const first = await reopen(tx, "Fali fotografija kotlovnice");
      const second = await reopen(tx, "Fali fotografija kotlovnice");
      await tx.exec("reset role");
      const audit = await rows<{ new_values: Record<string, unknown> }>(
        tx,
        "select new_values from audit_log where object_type = 'work_order' and object_id = $1 and action = 'update' and new_values ? 'reopen_reason'",
        [wo3],
      );
      return { first, second, audit };
    });
    expect(result.first).toBe("in_progress");
    expect(result.second).toBe("in_progress");
    expect(result.audit).toEqual([
      {
        new_values: expect.objectContaining({
          status: "in_progress",
          reopen_reason: "Fali fotografija kotlovnice",
        }),
      },
    ]);
  });

  it("needs a reason, office staff, and an unpublished report", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await readyReport(tx);
        await submit(tx);
        await reopen(tx, " ");
      }),
    ).rejects.toThrow(/A reason is required/);
    await expect(
      asOwner(pg, async (tx) => {
        await readyReport(tx);
        await submit(tx);
        await publish(tx);
        await reopen(tx, "Greška");
      }),
    ).rejects.toThrow(/Only a submitted report that is not published can be reopened/);
  });

  it("resubmitting: a withdrawn finding's draft is cancelled, a new open issue gets one draft", async () => {
    const result = await asOwner(pg, async (tx) => {
      const kitchenIssue: Answer = {
        itemId: reportItems.perRoom,
        roomId: rooms.r1Kitchen.id,
        result: "issue",
        note: "Vlaga",
      };
      await readyReport(tx, okAnswers({ kitchen: kitchenIssue }));
      await submit(tx);
      await reopen(tx, "Pogrešna prostorija");
      await saveAnswers(tx, [
        { itemId: reportItems.perRoom, roomId: rooms.r1Kitchen.id, result: "ok" },
        { itemId: reportItems.perRoom, roomId: rooms.r1Boiler.id, result: "issue", note: "Vlaga" },
      ]);
      await submit(tx);
      await reopen(tx, "Još jednom");
      await submit(tx);
      await tx.exec("reset role");
      return rows<{ status: string; description: string; cancel_reason: string | null }>(
        tx,
        "select status, description, cancel_reason from work_order where parent_id = $1 order by status::text, description",
        [wo3],
      );
    });
    expect(result).toEqual([
      expect.objectContaining({
        status: "cancelled",
        description: "Provjeriti vlagu (Kuhinja): Vlaga",
      }),
      expect.objectContaining({
        status: "draft",
        description: "Provjeriti vlagu (Kotlovnica): Vlaga",
      }),
    ]);
  });

  it("a finding the office cancelled itself is not created again", async () => {
    const result = await asOwner(pg, async (tx) => {
      await readyReport(
        tx,
        okAnswers({
          kitchen: {
            itemId: reportItems.perRoom,
            roomId: rooms.r1Kitchen.id,
            result: "issue",
            note: "Vlaga",
          },
        }),
      );
      await submit(tx);
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'Nije potrebno' where parent_id = $1",
        [wo3],
      );
      await reopen(tx, "Dopuna");
      await submit(tx);
      await tx.exec("reset role");
      return rows<{ status: string }>(tx, "select status from work_order where parent_id = $1", [
        wo3,
      ]);
    });
    expect(result).toEqual([{ status: "cancelled" }]);
  });
});

describe("owners read published reports only through the owner_report views", () => {
  /** wo3 published with an issue, a photo and a water reading. */
  const published = async (tx: Transaction) => {
    await readyReport(
      tx,
      okAnswers({
        kitchen: {
          itemId: reportItems.perRoom,
          roomId: rooms.r1Kitchen.id,
          result: "issue",
          note: "Vlaga iza frižidera",
          urgency: "high",
        },
      }),
    );
    await tx.query("select public.save_meter_readings($1, $2)", [
      wo3,
      JSON.stringify([
        {
          id: "00000000-0000-4000-8000-000000000904",
          meterId: meters.m1Water.id,
          value: 120,
          photoId: (await addPhoto(tx)).id,
          readAt: "2030-01-10T08:00:00Z",
        },
      ]),
    ]);
    await submit(tx);
    await publish(tx, "Pronađena vlaga u kuhinji; predlažemo intervenciju.");
  };

  const asReader = (person: Person, publish: boolean) =>
    asOwner(pg, async (tx) => {
      if (publish) await published(tx);
      else {
        await readyReport(tx);
        await submit(tx);
      }
      await become(tx, claimsFor(person));
      return {
        reports: await rows<Record<string, unknown>>(
          tx,
          "select * from owner_report where id = $1",
          [wo3],
        ),
        answers: await rows<Record<string, unknown>>(
          tx,
          "select * from owner_report_answer where work_order_id = $1 order by room_name nulls last",
          [wo3],
        ),
        photos: await rows(tx, "select * from owner_report_photo where work_order_id = $1", [wo3]),
        readings: await rows<Record<string, unknown>>(
          tx,
          "select * from owner_report_meter_reading where work_order_id = $1",
          [wo3],
        ),
        baseOrders: await rows(tx, "select id from work_order"),
        baseAnswers: await rows(tx, "select id from checklist_answer"),
        basePhotos: await rows(tx, "select id from photo where work_order_id is not null"),
        baseReadings: await rows(tx, "select id from meter_reading"),
      };
    });

  it("the owner sees the published report: note, answers with labels, photos and readings", async () => {
    const seen = await asReader("owner1", true);
    expect(seen.reports).toEqual([
      expect.objectContaining({
        id: wo3,
        property_id: properties.p1.id,
        type: "visit",
        owner_note: "Pronađena vlaga u kuhinji; predlažemo intervenciju.",
        has_findings: true,
        // The facade photo and the meter photo (FA-26).
        photo_count: 2,
      }),
    ]);
    expect(
      seen.answers.map((a) => [a.item_label, a.room_name, a.result, a.note, a.urgency]),
    ).toEqual([
      ["Provjeriti vlagu", "Kotlovnica", "ok", null, null],
      ["Provjeriti vlagu", "Kuhinja", "issue", "Vlaga iza frižidera", "high"],
      ["Fotografisati fasadu", null, "ok", null, null],
    ]);
    expect(seen.photos).toHaveLength(2);
    expect(seen.readings).toEqual([
      expect.objectContaining({
        photo_id: expect.any(String),
        meter_label: "Voda",
        meter_type: "water",
        unit: "m3",
        value: "120.000",
      }),
    ]);
  });

  it("but never the work order or the report's base tables", async () => {
    const seen = await asReader("owner1", true);
    expect(seen.baseOrders).toEqual([]);
    expect(seen.baseAnswers).toEqual([]);
    expect(seen.basePhotos).toEqual([]);
    expect(seen.baseReadings).toEqual([]);
    await expect(
      asOwner(pg, async (tx) => {
        await published(tx);
        await become(tx, claimsFor("owner1"));
        await tx.query("select description from owner_report");
      }),
    ).rejects.toThrow(/column "description" does not exist/);
  });

  it("the views list only safe columns", async () => {
    const columns = await asOwner(pg, async (tx) => {
      const result: Record<string, string[]> = {};
      for (const view of [
        "owner_report",
        "owner_report_answer",
        "owner_report_photo",
        "owner_report_meter_reading",
      ]) {
        result[view] = (
          await rows<{ column_name: string }>(
            tx,
            "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position",
            [view],
          )
        ).map((r) => r.column_name);
      }
      return result;
    });
    expect(columns).toEqual({
      owner_report: [
        "id",
        "property_id",
        "type",
        "scheduled_from",
        "scheduled_to",
        "started_at",
        "completed_at",
        "published_at",
        "owner_note",
        "has_findings",
        "photo_count",
      ],
      owner_report_answer: [
        "id",
        "work_order_id",
        "room_id",
        "room_name",
        "item_id",
        "item_label",
        "result",
        "note",
        "urgency",
        "resolved_on_site",
      ],
      owner_report_photo: [
        "id",
        "work_order_id",
        "room_id",
        "answer_id",
        "taken_at",
        "storage_path",
        "content_type",
      ],
      owner_report_meter_reading: [
        "id",
        "work_order_id",
        "meter_id",
        "meter_label",
        "meter_type",
        "unit",
        "value",
        "read_at",
        "photo_id",
      ],
    });
  });

  it("nothing before publishing", async () => {
    const seen = await asReader("owner1", false);
    expect([seen.reports, seen.answers, seen.photos, seen.readings].flat()).toEqual([]);
  });

  it("family members see it too; other customers and tenants do not", async () => {
    expect((await asReader("member1", true)).reports).toHaveLength(1);
    for (const person of ["owner2", "ownerB", "adminB"] as const) {
      const seen = await asReader(person, true);
      expect([seen.reports, seen.answers, seen.photos, seen.readings].flat(), person).toEqual([]);
    }
  });

  it("the views cannot be written", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await published(tx);
        await become(tx, claimsFor("owner1"));
        await tx.query("update owner_report set owner_note = 'x'");
      }),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("technicians (technician access on since migration 0027)", () => {
  it("the assigned technician enters and submits; the app channel is recorded", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      await start(tx, wo3, null);
      await saveAnswers(tx, okAnswers());
      await addPhoto(tx, { answerId: await answerId(tx, reportItems.photo) });
      const submitted = await submit(tx);
      let publishError = "";
      await tx.query("savepoint s");
      try {
        await publish(tx);
      } catch (error) {
        publishError = (error as Error).message;
      }
      await tx.query("rollback to savepoint s");
      await tx.exec("reset role");
      const order = await one<Record<string, unknown>>(
        tx,
        "select performed_by, entered_by, entered_via from work_order where id = $1",
        [wo3],
      );
      return { submitted, publishError, order };
    });
    expect(result).toEqual({
      submitted: "completed",
      publishError: expect.stringMatching(/Only office staff can publish a report/),
      order: {
        performed_by: people.technicianA.id,
        entered_by: people.technicianA.id,
        entered_via: "field_app",
      },
    });
  });

  it("a repeated submit after auto-publishing (AP-45) answers with the state, not 'not found'", async () => {
    const result = await asOwner(pg, async (tx) => {
      await autoPublish(tx, true);
      await become(tx, claimsFor("technicianA"));
      await start(tx, wo3, null);
      await saveAnswers(tx, okAnswers());
      await addPhoto(tx, { answerId: await answerId(tx, reportItems.photo) });
      const first = await submit(tx);
      // The app lost the answer and sends the same command again.
      const again = await submit(tx);
      // Everything else stays hidden from the technician once published.
      let startError = "";
      await tx.query("savepoint s");
      try {
        await start(tx, wo3, null);
      } catch (error) {
        startError = (error as Error).message;
      }
      await tx.query("rollback to savepoint s");
      return { first, again, startError };
    });
    expect(result).toEqual({
      first: "reviewed",
      again: "reviewed",
      startError: expect.stringMatching(/Work order not found/),
    });
  });

  it("a repeated submit by another technician still finds no order", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await autoPublish(tx, true);
        await readyReport(tx);
        await submit(tx);
        await become(tx, {
          sub: technicians.technician2.id,
          tenant_id: tenantA,
          staff_role: "technician",
          aal: "aal2",
        });
        await submit(tx);
      }),
    ).rejects.toThrow(/Work order not found/);
  });

  it("another technician sees none of the report's answers, readings or photos", async () => {
    const seen = await asOwner(pg, async (tx) => {
      await readyReport(tx);
      await tx.query("select public.save_meter_readings($1, $2)", [
        wo3,
        JSON.stringify([
          { id: "00000000-0000-4000-8000-000000000905", meterId: meters.m1Water.id, value: 120 },
        ]),
      ]);
      const count = async () => [
        (await rows(tx, "select id from checklist_answer")).length,
        (await rows(tx, "select id from meter_reading where work_order_id = $1", [wo3])).length,
        (await rows(tx, "select id from photo where work_order_id is not null")).length,
      ];
      await become(tx, claimsFor("technicianA"));
      const assigned = await count();
      await become(tx, {
        sub: technicians.technician2.id,
        tenant_id: tenantA,
        staff_role: "technician",
        aal: "aal2",
      });
      return { assigned, other: await count() };
    });
    expect(seen).toEqual({ assigned: [3, 1, 1], other: [0, 0, 0] });
  });

  it("another technician or tenant finds no order", async () => {
    for (const claims of [
      {
        sub: technicians.technician2.id,
        tenant_id: tenantA,
        staff_role: "technician",
        aal: "aal2" as const,
      },
      {
        sub: technicians.technicianB.id,
        tenant_id: tenantB,
        staff_role: "technician",
        aal: "aal2" as const,
      },
    ]) {
      await expect(
        asOwner(pg, async (tx) => {
          await become(tx, claims);
          await start(tx, wo3, null);
        }),
      ).rejects.toThrow(/Work order not found/);
    }
  });
});
