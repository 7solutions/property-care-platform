import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  meters,
  people,
  properties,
  reportItems,
  reportOrders,
  reportTemplate,
  rooms,
  seed,
  seedCatalog,
  seedProperties,
  seedReports,
  seedWorkOrders,
  technicians,
  tenantA,
  tenantB,
} from "./fixtures";
import { asOwner, asUser, become, createTestDb, rows, type Claims } from "./harness";

// Field app PR 4 (migration 0032): an urgent finding raises an alert for the office at once,
// before the report is submitted (FA-32), with whether the technician called the office; the
// last published visits of the property in a restricted view (no prices, internal notes or
// technician names); and the office's phone number as a tenant setting.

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
const technicianA = claimsFor("technicianA");
const dispatcherA = claimsFor("dispatcherA");
const adminA = claimsFor("adminA");
const technician2: Claims = {
  sub: technicians.technician2.id,
  tenant_id: tenantA,
  staff_role: "technician",
  aal: "aal2",
};
const adminB = claimsFor("adminB");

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

const answer = (urgency: string | null, result = "issue") => ({
  itemId: reportItems.photo,
  roomId: null,
  result,
  note: result === "issue" ? "Curi voda ispod sudopera" : null,
  urgency,
});

async function startedWith(tx: Transaction, ...answers: unknown[]) {
  await become(tx, technicianA);
  await tx.query("select public.start_work_order($1)", [wo3]);
  for (const a of answers) {
    await tx.query("select public.save_checklist_answers($1, $2)", [wo3, JSON.stringify([a])]);
  }
}

type Alert = {
  id: string;
  work_order_id: string;
  property_id: string;
  answer_id: string;
  raised_by: string;
  raised_at: string;
  called_office_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
};

const alerts = (tx: Transaction) => rows<Alert>(tx, "select * from field_alert order by raised_at");

describe("urgent finding alert (FA-32)", () => {
  it("is raised as soon as the technician saves an urgent issue, before submit, and audited", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"));
      await tx.exec("reset role");
      const [alert] = await alerts(tx);
      expect(alert).toMatchObject({
        work_order_id: wo3,
        property_id: properties.p1.id,
        raised_by: people.technicianA.id,
        called_office_at: null,
        acknowledged_at: null,
      });
      const status = await one<{ status: string }>(
        tx,
        "select status from work_order where id = $1",
        [wo3],
      );
      expect(status.status).toBe("in_progress");
      const audit = await rows<{ action: string; actor_id: string }>(
        tx,
        "select action, actor_id from audit_log where object_type = 'field_alert' and object_id = $1",
        [alert!.id],
      );
      expect(audit).toEqual([{ action: "insert", actor_id: people.technicianA.id }]);
    });
  });

  it("only for 'urgent': normal and high issues, and other results, raise nothing", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("high"), answer("normal"), answer(null, "ok"));
      await tx.exec("reset role");
      expect(await alerts(tx)).toEqual([]);
    });
  });

  it("one alert per answer: saving it again, or back to urgent after a change, adds none", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"), answer("urgent"), answer("high"), answer("urgent"));
      await tx.exec("reset role");
      expect(await alerts(tx)).toHaveLength(1);
    });
  });

  it("an urgent answer saved by the office raises no alert (it is the office)", async () => {
    await asOwner(pg, async (tx) => {
      await become(tx, technicianA);
      await tx.query("select public.start_work_order($1)", [wo3]);
      await become(tx, dispatcherA);
      await tx.query("select public.save_checklist_answers($1, $2)", [
        wo3,
        JSON.stringify([answer("urgent")]),
      ]);
      await tx.exec("reset role");
      expect(await alerts(tx)).toEqual([]);
    });
  });

  it("is read by the office of its tenant only", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"));
      const seen: Record<string, number> = {};
      for (const [name, claims] of [
        ["dispatcherA", dispatcherA],
        ["adminA", adminA],
        ["technicianA", technicianA],
        ["technician2", technician2],
        ["owner1", claimsFor("owner1")],
        ["adminB", adminB],
        ["dispatcherA at aal1", claimsFor("dispatcherA", "aal1")],
      ] as const) {
        await become(tx, claims);
        seen[name] = (await alerts(tx)).length;
      }
      expect(seen).toEqual({
        dispatcherA: 1,
        adminA: 1,
        technicianA: 0,
        technician2: 0,
        owner1: 0,
        adminB: 0,
        "dispatcherA at aal1": 0,
      });
    });
  });

  it("cannot be written directly by anyone", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"));
      await tx.exec("reset role");
      const [alert] = await alerts(tx);
      for (const claims of [dispatcherA, adminA, technicianA]) {
        await become(tx, claims);
        expect(
          await attempt(tx, () =>
            tx.query("update field_alert set acknowledged_at = now() where id = $1", [alert!.id]),
          ),
        ).toMatch(/permission denied/);
        expect(
          await attempt(tx, () => tx.query("delete from field_alert where id = $1", [alert!.id])),
        ).toMatch(/permission denied/);
        expect(
          await attempt(tx, () =>
            tx.query(
              "insert into field_alert (tenant_id, work_order_id, property_id, answer_id, raised_by) values ($1, $2, $3, $4, $5)",
              [tenantA, wo3, properties.p1.id, alert!.answer_id, people.technicianA.id],
            ),
          ),
        ).toMatch(/permission denied/);
      }
    });
  });

  it("records the technician's call to the office once, audited; only the order's technician", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"));
      const call = () =>
        one<{ called: string | null }>(
          tx,
          "select public.record_urgent_call($1, $2, $3, $4) as called",
          [wo3, reportItems.photo, null, "2026-01-10T07:42:00Z"],
        );
      await become(tx, technician2);
      expect(await attempt(tx, call)).toBe("Work order not found");
      await become(tx, dispatcherA);
      expect(await attempt(tx, call)).toBe("Work order not found");
      await become(tx, technicianA);
      expect(new Date((await call()).called!).toISOString()).toBe("2026-01-10T07:42:00.000Z");
      // A second tap (or a retried command) keeps the first time.
      expect(
        new Date(
          (
            await one<{ called: string }>(
              tx,
              "select public.record_urgent_call($1, $2, $3, $4) as called",
              [wo3, reportItems.photo, null, "2026-01-10T07:50:00Z"],
            )
          ).called,
        ).toISOString(),
      ).toBe("2026-01-10T07:42:00.000Z");
      await tx.exec("reset role");
      const [alert] = await alerts(tx);
      expect(new Date(alert!.called_office_at!).toISOString()).toBe("2026-01-10T07:42:00.000Z");
      const audit = await rows<{ action: string }>(
        tx,
        "select action from audit_log where object_type = 'field_alert' and object_id = $1 order by created_at",
        [alert!.id],
      );
      expect(audit.map((a) => a.action)).toEqual(["insert", "update"]);
    });
  });

  it("a call for an answer without an alert records nothing and refuses nothing", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("high"));
      const result = await one<{ called: string | null }>(
        tx,
        "select public.record_urgent_call($1, $2, $3, now()) as called",
        [wo3, reportItems.photo, null],
      );
      expect(result.called).toBeNull();
    });
  });

  it("a call time in the future is taken as now", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"));
      const result = await one<{ late: boolean }>(
        tx,
        "select public.record_urgent_call($1, $2, $3, now() + interval '2 days') <= now() as late",
        [wo3, reportItems.photo, null],
      );
      expect(result.late).toBe(true);
    });
  });

  it("is acknowledged by the office ('Preuzeto'), once, audited", async () => {
    await asOwner(pg, async (tx) => {
      await startedWith(tx, answer("urgent"));
      await tx.exec("reset role");
      const [alert] = await alerts(tx);
      const acknowledge = () => tx.query("select public.acknowledge_field_alert($1)", [alert!.id]);
      await become(tx, technicianA);
      expect(await attempt(tx, acknowledge)).toBe("Not allowed");
      await become(tx, adminB);
      expect(await attempt(tx, acknowledge)).toBe("Alert not found");
      await become(tx, dispatcherA);
      await acknowledge();
      await become(tx, adminA);
      await acknowledge();
      await tx.exec("reset role");
      const [after] = await alerts(tx);
      expect(after!.acknowledged_by).toBe(people.dispatcherA.id);
      expect(after!.acknowledged_at).not.toBeNull();
      const audit = await rows<{ action: string; actor_id: string }>(
        tx,
        "select action, actor_id from audit_log where object_type = 'field_alert' and object_id = $1 and action = 'update'",
        [alert!.id],
      );
      expect(audit).toEqual([{ action: "update", actor_id: people.dispatcherA.id }]);
    });
  });
});

type Visit = {
  id: string;
  type: string;
  completedAt: string | null;
  findings: {
    itemLabel: string | null;
    roomName: string | null;
    result: string;
    note: string | null;
    urgency: string | null;
    resolvedOnSite: boolean;
  }[];
  readings: {
    meterId: string;
    label: string | null;
    meterType: string;
    unit: string;
    value: number;
    readAt: string;
    warning: string | null;
  }[];
};

const history = (tx: Transaction, order = wo3) =>
  one<{ visits: Visit[] }>(tx, "select public.field_recent_visits($1) as visits", [order]);

/** pastB becomes a visit with the report template's checklist and two findings. */
async function pastBWithFindings(tx: Transaction) {
  // The checklist is copied from the template (nobody writes it directly).
  await tx.query(
    "update work_order set checklist_template_id = $2, owner_note = 'Za vlasnika' where id = $1",
    [reportOrders.pastB.id, reportTemplate.id],
  );
  await tx.query(
    "insert into checklist_answer (tenant_id, work_order_id, property_id, item_id, room_id, result, note, urgency) values ($1, $2, $3, $4, $5, 'issue', 'Vlaga u uglu', 'high'), ($1, $2, $3, $6, null, 'ok', null, null)",
    [
      tenantA,
      reportOrders.pastB.id,
      properties.p1.id,
      reportItems.perRoom,
      rooms.r1Kitchen.id,
      reportItems.photo,
    ],
  );
}

describe("recent visits of the property (restricted view)", () => {
  it("the order's technician gets the last published visits, newest first, with findings and readings", async () => {
    await asOwner(pg, async (tx) => {
      await pastBWithFindings(tx);
      await become(tx, technicianA);
      const { visits } = await history(tx);
      expect(visits.map((v) => v.id)).toEqual([reportOrders.pastB.id, reportOrders.pastA.id]);
      expect(visits[0]!.findings).toEqual([
        {
          itemLabel: "Provjeriti vlagu",
          roomName: "Kuhinja",
          result: "issue",
          note: "Vlaga u uglu",
          urgency: "high",
          resolvedOnSite: false,
        },
      ]);
      expect(visits[0]!.readings).toEqual([
        {
          meterId: meters.m1Water.id,
          label: "Voda",
          meterType: "water",
          unit: "m3",
          value: 110,
          readAt: expect.any(String),
          warning: null,
        },
      ]);
      expect(visits[0]!.completedAt).not.toBeNull();
    });
  });

  it("has no prices, internal or owner notes, technician names or ids, nor access details", async () => {
    await asOwner(pg, async (tx) => {
      await pastBWithFindings(tx);
      await become(tx, technicianA);
      const text = JSON.stringify(await history(tx));
      expect(text).not.toMatch(/Za vlasnika|Interna|ownerNote|price|cents|technician/i);
      expect(text).not.toContain(people.technicianA.id);
      expect(Object.keys((await history(tx)).visits[0]!).sort()).toEqual(
        ["completedAt", "findings", "id", "readings", "type"].sort(),
      );
    });
  });

  it("at most 3; unpublished, deleted and other properties' visits are left out", async () => {
    await asOwner(pg, async (tx) => {
      for (const [n, at] of ["2029-09-10", "2029-10-10", "2029-08-10"].entries()) {
        await tx.query(
          "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to, status, started_at, finished_at, published_at) values ($1, $2, $3, 'visit', $4, $5, $5::timestamptz + interval '1 hour', 'reviewed', $5, $5, $5)",
          [
            `00000000-0000-4000-8000-00000000090${n}`,
            tenantA,
            properties.p1.id,
            people.technicianA.id,
            at,
          ],
        );
      }
      // Completed but not published, a deleted one, and a published visit of p2.
      await tx.query(
        "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to, status, started_at, finished_at) values ('00000000-0000-4000-8000-000000000910', $1, $2, 'visit', $3, '2029-12-20', '2029-12-20T01:00:00Z', 'completed', '2029-12-20', '2029-12-20')",
        [tenantA, properties.p1.id, people.technicianA.id],
      );
      await tx.query(
        "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to, status, started_at, finished_at, published_at, deleted_at) values ('00000000-0000-4000-8000-000000000911', $1, $2, 'visit', $3, '2029-12-21', '2029-12-21T01:00:00Z', 'reviewed', '2029-12-21', '2029-12-21', '2029-12-21', now())",
        [tenantA, properties.p1.id, people.technicianA.id],
      );
      await tx.query(
        "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to, status, started_at, finished_at, published_at) values ('00000000-0000-4000-8000-000000000912', $1, $2, 'visit', $3, '2029-12-22', '2029-12-22T01:00:00Z', 'reviewed', '2029-12-22', '2029-12-22', '2029-12-22')",
        [tenantA, properties.p2.id, people.technicianA.id],
      );
      await become(tx, technicianA);
      const { visits } = await history(tx);
      expect(visits.map((v) => v.id)).toEqual([
        reportOrders.pastB.id,
        reportOrders.pastA.id,
        "00000000-0000-4000-8000-000000000901",
      ]);
    });
  });

  it("only for the order's technician while the order is open", async () => {
    await asOwner(pg, async (tx) => {
      for (const claims of [technician2, dispatcherA, adminA, claimsFor("owner1"), adminB]) {
        await become(tx, claims);
        expect(await attempt(tx, () => history(tx))).toBe("Work order not found");
      }
      await tx.exec("reset role");
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1",
        [wo3],
      );
      await become(tx, technicianA);
      expect(await attempt(tx, () => history(tx))).toBe("Work order not found");
    });
  });

  it("a property without published visits gives an empty list", async () => {
    await asUser(pg, claimsFor("technicianA"), async (tx) => {
      await tx.exec("reset role");
      await tx.query(
        "update work_order set published_at = null, status = 'completed' where id in ($1, $2)",
        [reportOrders.pastA.id, reportOrders.pastB.id],
      );
      await become(tx, technicianA);
      expect((await history(tx)).visits).toEqual([]);
    });
  });
});

describe("the office's phone number (tenant setting)", () => {
  const setPhone = (tx: Transaction, kind: string, phone: string | null) =>
    one<{ phones: Record<string, string> }>(
      tx,
      "select public.set_tenant_phone($1, $2) as phones",
      [kind, phone],
    );
  const phonesAs = async (tx: Transaction, claims: Claims) => {
    await become(tx, claims);
    return (await rows<{ phones: unknown }>(tx, "select public.tenant_phones() as phones"))[0]
      ?.phones;
  };

  it("an admin sets it (normalized), audited; everyone on the staff reads it", async () => {
    await asOwner(pg, async (tx) => {
      await become(tx, adminA);
      expect((await setPhone(tx, "office", "  +387 51 123-456 ")).phones).toEqual({
        office: "+387 51 123-456",
      });
      expect(await phonesAs(tx, technicianA)).toEqual({ office: "+387 51 123-456" });
      expect(await phonesAs(tx, dispatcherA)).toEqual({ office: "+387 51 123-456" });
      expect(await phonesAs(tx, adminB)).toEqual({});
      await tx.exec("reset role");
      const audit = await rows<{ old_values: unknown; new_values: unknown }>(
        tx,
        "select old_values, new_values from audit_log where object_type = 'tenant' and object_id = $1 and new_values ? 'phones'",
        [tenantA],
      );
      expect(audit).toEqual([
        { old_values: { phones: {} }, new_values: { phones: { office: "+387 51 123-456" } } },
      ]);
    });
  });

  it("only admins; a known kind; a plausible number; empty clears it", async () => {
    await asOwner(pg, async (tx) => {
      for (const claims of [dispatcherA, technicianA, claimsFor("owner1")]) {
        await become(tx, claims);
        expect(await attempt(tx, () => setPhone(tx, "office", "+387 51 123 456"))).toBe(
          "Only an admin can change tenant settings",
        );
      }
      await become(tx, adminA);
      // Too few or too many digits, too long, and enough digits with other characters.
      const bad = [
        "123",
        "telefon kancelarije",
        "+387 51 123 456 789 012 345 678",
        "<script>",
        "tel. 051 123 456",
        "051 123 456;",
        "<b>051123456</b>",
        "051-123-456-",
      ];
      for (const phone of bad) {
        expect(await attempt(tx, () => setPhone(tx, "office", phone))).toBe(
          "The phone number is not valid",
        );
      }
      expect(await attempt(tx, () => setPhone(tx, "onCall", "+387 51 123 456"))).toBe(
        "Unknown phone kind",
      );
      await setPhone(tx, "office", "051 123 456");
      expect((await setPhone(tx, "office", "  ")).phones).toEqual({});
      expect(await phonesAs(tx, technicianA)).toEqual({});
    });
  });

  it("other settings are left as they were", async () => {
    await asOwner(pg, async (tx) => {
      await tx.query(
        "update tenant set settings = settings || '{\"autoPublishCleanReports\": true}' where id = $1",
        [tenantA],
      );
      await become(tx, adminA);
      await setPhone(tx, "office", "+387 51 123 456");
      await tx.exec("reset role");
      const settings = await one<{ settings: Record<string, unknown> }>(
        tx,
        "select settings from tenant where id = $1",
        [tenantA],
      );
      expect(settings.settings).toEqual({
        autoPublishCleanReports: true,
        phones: { office: "+387 51 123 456" },
      });
    });
  });
});

it("tenant B's technician sees nothing of tenant A", async () => {
  await asOwner(pg, async (tx) => {
    await startedWith(tx, answer("urgent"));
    await become(tx, {
      sub: technicians.technicianB.id,
      tenant_id: tenantB,
      staff_role: "technician",
      aal: "aal2",
    });
    expect(await alerts(tx)).toEqual([]);
    expect(await attempt(tx, () => history(tx))).toBe("Work order not found");
  });
});
