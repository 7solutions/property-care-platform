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
} from "./fixtures";
import { asOwner, become, createTestDb, rows, type Claims } from "./harness";

// Field app PR 3a, offline sync on the server (migration 0031): the Idempotency-Key store (a
// repeated write gets the stored answer, kept 30 days, per user), removing a wrong photo before
// submit (soft delete, audited; a removed meter photo leaves its reading without one), removed
// photos no longer count anywhere, and which of a technician's orders were cancelled (so the app
// may offer to discard its local data).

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

const hash = (n: number) => n.toString(16).padStart(64, "0");

type Stored = {
  method: string;
  path: string;
  body_hash: string;
  status: number;
  response: unknown;
};

const lookup = (tx: Transaction, key: string) =>
  rows<Stored>(tx, "select * from public.idempotent_response($1)", [key]);

const save = (
  tx: Transaction,
  key: string,
  values: Partial<{
    method: string;
    path: string;
    hash: string;
    status: number;
    response: unknown;
  }> = {},
) =>
  rows<Stored>(tx, "select * from public.save_idempotent_response($1, $2, $3, $4, $5, $6)", [
    key,
    values.method ?? "PUT",
    values.path ?? `/api/v1/work-orders/${wo3}/answers`,
    values.hash ?? hash(1),
    values.status ?? 200,
    JSON.stringify(values.response ?? { ok: true }),
  ]);

describe("the Idempotency-Key store", () => {
  it("keeps the first answer for the user's key and gives it back", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      const first = await save(tx, "key-1", { response: { first: true } });
      // A parallel retry stored nothing new: the first answer wins.
      const second = await save(tx, "key-1", { hash: hash(2), response: { second: true } });
      const read = await lookup(tx, "key-1");
      const missing = await lookup(tx, "key-unknown");
      return { first, second, read, missing };
    });
    const stored = {
      method: "PUT",
      path: `/api/v1/work-orders/${wo3}/answers`,
      body_hash: hash(1),
      status: 200,
      response: { first: true },
    };
    expect(result.first).toEqual([stored]);
    expect(result.second).toEqual([stored]);
    expect(result.read).toEqual([stored]);
    expect(result.missing).toEqual([]);
  });

  it("keys are per user: another user's key is unknown and theirs is separate", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      await save(tx, "shared-key", { response: { who: "technicianA" } });
      await become(tx, technician2);
      const before = await lookup(tx, "shared-key");
      const own = await save(tx, "shared-key", { response: { who: "technician2" } });
      await become(tx, claimsFor("dispatcherA"));
      const office = await lookup(tx, "shared-key");
      await become(tx, technicianB);
      const otherTenant = await lookup(tx, "shared-key");
      await become(tx, claimsFor("technicianA"));
      const mine = await lookup(tx, "shared-key");
      return { before, own, office, otherTenant, mine };
    });
    expect(result.before).toEqual([]);
    expect(result.own[0]!.response).toEqual({ who: "technician2" });
    expect(result.office).toEqual([]);
    expect(result.otherTenant).toEqual([]);
    expect(result.mine[0]!.response).toEqual({ who: "technicianA" });
  });

  it("keeps an answer 30 days; an expired key is unknown and can be used again", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      await save(tx, "old-key", { response: { old: true } });
      await tx.exec("reset role");
      const kept = await one<{ days: number }>(
        tx,
        "select extract(epoch from expires_at - created_at) / 86400 as days from api_idempotency where key = 'old-key'",
      );
      await tx.query(
        "update api_idempotency set expires_at = now() - interval '1 second' where key = 'old-key'",
      );
      await become(tx, claimsFor("technicianA"));
      const expired = await lookup(tx, "old-key");
      const reused = await save(tx, "old-key", { hash: hash(3), response: { renewed: true } });
      await tx.exec("reset role");
      const count = await one<{ n: number }>(
        tx,
        "select count(*)::int as n from api_idempotency where key = 'old-key'",
      );
      return { days: Number(kept.days), expired, reused, count: count.n };
    });
    expect(result.days).toBe(30);
    expect(result.expired).toEqual([]);
    expect(result.reused[0]).toMatchObject({ body_hash: hash(3), response: { renewed: true } });
    expect(result.count).toBe(1);
  });

  it("stores only successful answers of writes, with a sound key and hash", async () => {
    const outcomes = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      const results: Record<string, string> = {};
      const cases: [string, Parameters<typeof save>[2], string?][] = [
        ["ok", {}],
        ["created", { status: 201 }],
        ["not found", { status: 404 }],
        ["server error", { status: 500 }],
        ["informational", { status: 199 }],
        ["get", { method: "GET" }],
        ["delete", { method: "DELETE" }],
        ["short hash", { hash: "abc" }],
        ["upper-case hash", { hash: "A".repeat(64) }],
        ["empty key", {}, ""],
        ["long key", {}, "k".repeat(256)],
        ["relative path", { path: "work-orders" }],
      ];
      let n = 0;
      for (const [name, values, key] of cases) {
        n += 1;
        results[name] = await attempt(tx, () => save(tx, key ?? `case-${n}`, values));
      }
      return results;
    });
    expect(outcomes).toEqual({
      ok: "ok",
      created: "ok",
      "not found": expect.stringMatching(/api_idempotency_status/),
      "server error": expect.stringMatching(/api_idempotency_status/),
      informational: expect.stringMatching(/api_idempotency_status/),
      get: expect.stringMatching(/api_idempotency_method/),
      delete: "ok",
      "short hash": expect.stringMatching(/api_idempotency_body_hash/),
      "upper-case hash": expect.stringMatching(/api_idempotency_body_hash/),
      "empty key": expect.stringMatching(/api_idempotency_key/),
      "long key": expect.stringMatching(/api_idempotency_key/),
      "relative path": expect.stringMatching(/api_idempotency_path/),
    });
  });

  it("only staff with two-factor login use it; owners and aal1 sessions are refused", async () => {
    const outcomes = await asOwner(pg, async (tx) => {
      const results: Record<string, [string, string]> = {};
      for (const [name, claims] of [
        ["owner", claimsFor("owner1")],
        ["technician aal1", claimsFor("technicianA", "aal1")],
        ["dispatcher aal1", claimsFor("dispatcherA", "aal1")],
      ] as const) {
        await become(tx, claims);
        results[name] = [
          await attempt(tx, () => save(tx, `refused-${name}`)),
          await attempt(tx, () => lookup(tx, `refused-${name}`)),
        ];
      }
      return results;
    });
    for (const [saved, read] of Object.values(outcomes)) {
      expect(saved).toMatch(/Not allowed/);
      expect(read).toMatch(/Not allowed/);
    }
  });

  it("the table is read-only to users, and each sees only their own rows", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      await save(tx, "row-key");
      await become(tx, technician2);
      await save(tx, "row-key-2");
      const own = await rows<{ key: string }>(tx, "select key from api_idempotency order by key");
      const insert = await attempt(tx, () =>
        tx.query(
          "insert into api_idempotency (tenant_id, user_id, key, method, path, body_hash, status, response) values ($1, $2, 'x', 'PUT', '/api/v1/x', $3, 200, '{}')",
          [tenantA, technicians.technician2.id, hash(9)],
        ),
      );
      const update = await attempt(tx, () =>
        tx.query("update api_idempotency set response = '{}'"),
      );
      const remove = await attempt(tx, () => tx.query("delete from api_idempotency"));
      return { own, insert, update, remove };
    });
    expect(result.own).toEqual([{ key: "row-key-2" }]);
    for (const outcome of [result.insert, result.update, result.remove]) {
      expect(outcome).toMatch(/permission denied/);
    }
  });
});

/** wo3 started by its technician; both rooms checked and the photo item answered. */
async function startedVisit(tx: Transaction) {
  await become(tx, claimsFor("technicianA"));
  await tx.query("select public.start_work_order($1)", [wo3]);
  await tx.query("select public.save_checklist_answers($1, $2)", [
    wo3,
    JSON.stringify([
      { itemId: reportItems.perRoom, roomId: rooms.r1Kitchen.id, result: "ok" },
      { itemId: reportItems.perRoom, roomId: rooms.r1Boiler.id, result: "ok" },
      { itemId: reportItems.photo, roomId: null, result: "ok" },
    ]),
  ]);
}

let photoCounter = 0;
/** A photo of wo3, uploaded by whoever is signed in (the uploader is set by the database). */
const addPhoto = async (tx: Transaction, answerId: string | null = null, order = wo3) => {
  photoCounter += 1;
  return (
    await one<{ id: string }>(
      tx,
      "insert into photo (tenant_id, property_id, work_order_id, answer_id, storage_path, content_type, size_bytes) values ($1, $2, $3, $4, $5, 'image/jpeg', 1000) returning id",
      [tenantA, properties.p1.id, order, answerId, `sync/${photoCounter}.jpg`],
    )
  ).id;
};

const photoAnswerId = async (tx: Transaction) =>
  (
    await one<{ id: string }>(tx, "select public.work_order_photo_answer($1, $2, null) as id", [
      wo3,
      reportItems.photo,
    ])
  ).id;

const removePhoto = async (tx: Transaction, photoId: string, order = wo3) =>
  (
    await one<{ s: string }>(tx, "select public.remove_work_order_photo($1, $2) as s", [
      order,
      photoId,
    ])
  ).s;

const submit = (tx: Transaction) => tx.query("select public.submit_work_order($1, 45)", [wo3]);

/** The missing lists of a refused submit. */
async function missingOnSubmit(tx: Transaction) {
  await tx.exec("savepoint submit");
  try {
    await submit(tx);
    await tx.exec("release savepoint submit");
    return null;
  } catch (error) {
    await tx.exec("rollback to savepoint submit");
    const detail = (error as { detail?: string }).detail;
    return detail ? (JSON.parse(detail) as Record<string, unknown[]>) : (error as Error).message;
  }
}

const readingId = "00000000-0000-4000-8000-000000000915";

describe("removing a wrong photo before submit", () => {
  it("the technician removes their own photo: soft delete, audited, repeat is a no-op", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      const photo = await addPhoto(tx);
      const first = await removePhoto(tx, photo);
      const again = await removePhoto(tx, photo);
      await tx.exec("reset role");
      const row = await one<{ deleted: boolean; updated: boolean }>(
        tx,
        "select deleted_at is not null as deleted, updated_at >= created_at as updated from photo where id = $1",
        [photo],
      );
      const audit = await rows<{ actor_id: string; action: string; old_values: unknown }>(
        tx,
        "select actor_id, action, old_values from audit_log where object_type = 'photo' and object_id = $1",
        [photo],
      );
      return { first, again, row, audit, photo };
    });
    expect(result.first).toBe("removed");
    expect(result.again).toBe("removed");
    expect(result.row).toEqual({ deleted: true, updated: true });
    expect(result.audit).toEqual([
      {
        actor_id: people.technicianA.id,
        action: "delete",
        old_values: expect.objectContaining({
          work_order_id: wo3,
          storage_path: expect.stringMatching(/^sync\//),
        }),
      },
    ]);
  });

  it("the removed photo is gone from the technician's and the office's reads", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      const kept = await addPhoto(tx);
      const removed = await addPhoto(tx);
      await removePhoto(tx, removed);
      const visible = await rows<{ id: string }>(
        tx,
        "select id from photo where work_order_id = $1 and deleted_at is null order by id",
        [wo3],
      );
      return { kept, visible };
    });
    expect(result.visible).toEqual([{ id: result.kept }]);
  });

  it("a removed meter photo leaves its reading without one, so submit asks for a new photo", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      await addPhoto(tx, await photoAnswerId(tx));
      const meterPhoto = await addPhoto(tx);
      await tx.query("select public.save_meter_readings($1, $2)", [
        wo3,
        JSON.stringify([
          { id: readingId, meterId: meters.m1Water.id, value: 120, photoId: meterPhoto },
        ]),
      ]);
      await removePhoto(tx, meterPhoto);
      const reading = await one<{ photo_id: string | null }>(
        tx,
        "select photo_id from meter_reading where id = $1",
        [readingId],
      );
      const missing = await missingOnSubmit(tx);
      return { reading, missing };
    });
    expect(result.reading.photo_id).toBeNull();
    expect(result.missing).toEqual({
      missingAnswers: [],
      missingPhotos: [],
      missingMeterPhotos: [{ readingId, meterId: meters.m1Water.id }],
    });
  });

  it("a removed photo of an item that needs one no longer counts on submit", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      const answer = await photoAnswerId(tx);
      const photo = await addPhoto(tx, answer);
      await removePhoto(tx, photo);
      const missing = await missingOnSubmit(tx);
      // A new photo completes the report again.
      await addPhoto(tx, answer);
      const after = await missingOnSubmit(tx);
      return { missing, after, answer };
    });
    expect(result.missing).toEqual({
      missingAnswers: [],
      missingPhotos: [{ answerId: result.answer, itemId: reportItems.photo, roomId: null }],
      missingMeterPhotos: [],
    });
    expect(result.after).toBeNull();
  });

  it("a technician removes only their own photos; office staff may remove any", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      await become(tx, claimsFor("dispatcherA"));
      const officePhoto = await addPhoto(tx);
      await become(tx, claimsFor("technicianA"));
      const ownPhoto = await addPhoto(tx);
      const technicianOnOffice = await attempt(tx, () => removePhoto(tx, officePhoto));
      await become(tx, claimsFor("dispatcherA"));
      const officeOnTechnician = await attempt(tx, () => removePhoto(tx, ownPhoto));
      return { technicianOnOffice, officeOnTechnician };
    });
    expect(result.technicianOnOffice).toMatch(/Only your own photos can be removed/);
    expect(result.officeOnTechnician).toBe("ok");
  });

  it("only while the order is in progress", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      const photo = await addPhoto(tx, await photoAnswerId(tx));
      const extra = await addPhoto(tx);
      await submit(tx);
      await become(tx, claimsFor("technicianA"));
      const technician = await attempt(tx, () => removePhoto(tx, extra));
      await become(tx, claimsFor("dispatcherA"));
      const office = await attempt(tx, () => removePhoto(tx, photo));
      return { technician, office };
    });
    expect(result.technician).toMatch(/The work order is not in progress/);
    expect(result.office).toMatch(/The work order is not in progress/);
  });

  it("other technicians, other tenants, owners and aal1 sessions find no order", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      const photo = await addPhoto(tx);
      const outcomes: Record<string, string> = {};
      for (const [name, claims] of [
        ["technician2", technician2],
        ["technicianB", technicianB],
        ["adminB", claimsFor("adminB")],
        ["owner1", claimsFor("owner1")],
        ["technicianA aal1", claimsFor("technicianA", "aal1")],
      ] as const) {
        await become(tx, claims);
        outcomes[name] = await attempt(tx, () => removePhoto(tx, photo));
      }
      await tx.exec("reset role");
      const still = await one<{ deleted: boolean }>(
        tx,
        "select deleted_at is not null as deleted from photo where id = $1",
        [photo],
      );
      return { outcomes, still };
    });
    for (const outcome of Object.values(result.outcomes)) {
      expect(outcome).toMatch(/Work order not found/);
    }
    expect(result.still.deleted).toBe(false);
  });

  it("a photo of another order, or no photo at all, is not found on this order", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      await become(tx, claimsFor("dispatcherA"));
      await tx.query("select public.start_work_order($1)", [workOrders.wo1.id]);
      const elsewhere = await addPhoto(tx, null, workOrders.wo1.id);
      await become(tx, claimsFor("technicianA"));
      return {
        elsewhere: await attempt(tx, () => removePhoto(tx, elsewhere)),
        unknown: await attempt(tx, () => removePhoto(tx, "00000000-0000-4000-8000-000000000999")),
      };
    });
    expect(result.elsewhere).toMatch(/Photo not found/);
    expect(result.unknown).toMatch(/Photo not found/);
  });

  it("technicians can no longer delete photo rows outright; office staff still can", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      const technicianPhoto = await addPhoto(tx);
      const deleted = await rows(tx, "delete from photo where id = $1 returning id", [
        technicianPhoto,
      ]);
      await become(tx, claimsFor("dispatcherA"));
      const officeDeleted = await rows(tx, "delete from photo where id = $1 returning id", [
        technicianPhoto,
      ]);
      return { deleted: deleted.length, officeDeleted: officeDeleted.length };
    });
    expect(result.deleted).toBe(0);
    expect(result.officeDeleted).toBe(1);
  });

  it("owners never count removed photos in a published report", async () => {
    const result = await asOwner(pg, async (tx) => {
      await startedVisit(tx);
      await addPhoto(tx, await photoAnswerId(tx));
      const removed = await addPhoto(tx);
      await removePhoto(tx, removed);
      await submit(tx);
      await become(tx, claimsFor("dispatcherA"));
      await tx.query("select public.publish_work_order_report($1, null)", [wo3]);
      await become(tx, claimsFor("owner1"));
      const report = await one<{ photo_count: number }>(
        tx,
        "select photo_count from owner_report where id = $1",
        [wo3],
      );
      const photos = await rows(tx, "select id from owner_report_photo where work_order_id = $1", [
        wo3,
      ]);
      return { count: report.photo_count, photos: photos.length };
    });
    expect(result).toEqual({ count: 1, photos: 1 });
  });
});

const cancelledOf = (tx: Transaction, ids: string[]) =>
  rows<{ id: string }>(tx, "select id from public.field_cancelled_orders($1::uuid[]) as id", [
    ids,
  ]).then((found) => found.map((row) => row.id).sort());

describe("which of the technician's orders were cancelled", () => {
  it("names the caller's own cancelled orders among the ids asked about, nothing else", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'Vlasnik otkazao' where id = $1",
        [wo3],
      );
      const ids = [
        wo3,
        workOrders.wo1.id,
        workOrders.wo2.id,
        "00000000-0000-4000-8000-000000000999",
      ];
      await become(tx, claimsFor("technicianA"));
      const own = await cancelledOf(tx, ids);
      await become(tx, technician2);
      const otherTechnician = await cancelledOf(tx, ids);
      await become(tx, claimsFor("dispatcherA"));
      const office = await cancelledOf(tx, ids);
      await become(tx, claimsFor("technicianA", "aal1"));
      const aal1 = await cancelledOf(tx, ids);
      await become(tx, technicianB);
      const otherTenant = await cancelledOf(tx, ids);
      return { own, otherTechnician, office, aal1, otherTenant };
    });
    expect(result.own).toEqual([wo3]);
    expect(result.otherTechnician).toEqual([]);
    expect(result.office).toEqual([]);
    expect(result.aal1).toEqual([]);
    expect(result.otherTenant).toEqual([]);
  });

  it("a cancelled order given to another technician, or deleted, is not reported", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'Vlasnik otkazao', technician_id = $2 where id = $1",
        [wo3, technicians.technician2.id],
      );
      await become(tx, claimsFor("technicianA"));
      const reassigned = await cancelledOf(tx, [wo3]);
      await tx.exec("reset role");
      await tx.query("update work_order set technician_id = $2, deleted_at = now() where id = $1", [
        wo3,
        people.technicianA.id,
      ]);
      await become(tx, claimsFor("technicianA"));
      const deleted = await cancelledOf(tx, [wo3]);
      return { reassigned, deleted };
    });
    expect(result.reassigned).toEqual([]);
    expect(result.deleted).toEqual([]);
  });

  it("asks about at most 200 orders at once", async () => {
    const outcome = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA"));
      const ids = Array.from(
        { length: 201 },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      );
      return attempt(tx, () => cancelledOf(tx, ids));
    });
    expect(outcome).toMatch(/Too many work orders/);
  });
});
