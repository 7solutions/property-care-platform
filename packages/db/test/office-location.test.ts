import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimsFor, seed, tenantA } from "./fixtures";
import { asOwner, become, createTestDb, rows, type Claims } from "./harness";

// The map module (migration 0036, decided 2026-12-21): the office's location is a tenant setting
// ("officeLocation"), the start of the suggested visit order in the field app and the portal.
// Admins set it; every staff member of the tenant reads it.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const technicianA = claimsFor("technicianA");
const dispatcherA = claimsFor("dispatcherA");
const adminA = claimsFor("adminA");
const adminB = claimsFor("adminB");

const one = async <T>(tx: Transaction, sql: string, params: unknown[] = []) =>
  (await rows<T>(tx, sql, params))[0]!;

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

const setLocation = async (
  tx: Transaction,
  latitude: number | string | null,
  longitude: number | string | null,
) =>
  (
    await one<{ location: unknown }>(
      tx,
      "select public.set_office_location($1::numeric, $2::numeric) as location",
      [latitude, longitude],
    )
  ).location;

const locationAs = async (tx: Transaction, claims: Claims) => {
  await become(tx, claims);
  return (await one<{ location: unknown }>(tx, "select public.office_location() as location"))
    .location;
};

const auditOf = (tx: Transaction) =>
  rows<{ action: string; old_values: unknown; new_values: unknown }>(
    tx,
    "select action, old_values, new_values from audit_log where object_type = 'tenant' and object_id = $1 and new_values ? 'officeLocation'",
    [tenantA],
  );

describe("the office location (tenant setting)", () => {
  it("an admin sets it (six decimals), audited; everyone on the staff of the tenant reads it", async () => {
    await asOwner(pg, async (tx) => {
      await become(tx, adminA);
      expect(await setLocation(tx, 45.14491234, 17.2545)).toEqual({
        latitude: 45.144912,
        longitude: 17.2545,
      });
      for (const claims of [technicianA, dispatcherA, adminA]) {
        expect(await locationAs(tx, claims)).toEqual({ latitude: 45.144912, longitude: 17.2545 });
      }
      expect(await locationAs(tx, adminB)).toBeNull();
      await tx.exec("reset role");
      expect(await auditOf(tx)).toEqual([
        {
          action: "update",
          old_values: { officeLocation: null },
          new_values: { officeLocation: { latitude: 45.144912, longitude: 17.2545 } },
        },
      ]);
    });
  });

  it("the same location again writes nothing; clearing it (both empty) removes it, audited", async () => {
    await asOwner(pg, async (tx) => {
      await become(tx, adminA);
      await setLocation(tx, 45.1449, 17.2545);
      await setLocation(tx, "45.1449000", "17.25450");
      expect(await setLocation(tx, null, null)).toBeNull();
      expect(await locationAs(tx, technicianA)).toBeNull();
      await tx.exec("reset role");
      // One transaction: the entries share created_at, so compare them as a set.
      const entries = (await auditOf(tx)).map((entry) => entry.new_values);
      expect(entries).toHaveLength(2);
      expect(entries).toEqual(
        expect.arrayContaining([
          { officeLocation: { latitude: 45.1449, longitude: 17.2545 } },
          { officeLocation: null },
        ]),
      );
      const settings = await one<{ settings: Record<string, unknown> }>(
        tx,
        "select settings from tenant where id = $1",
        [tenantA],
      );
      expect(settings.settings).not.toHaveProperty("officeLocation");
    });
  });

  it("only admins of the tenant", async () => {
    await asOwner(pg, async (tx) => {
      for (const claims of [
        dispatcherA,
        technicianA,
        claimsFor("owner1"),
        { ...adminA, aal: "aal1" } as Claims,
      ]) {
        await become(tx, claims);
        expect(await attempt(tx, () => setLocation(tx, 45.1449, 17.2545))).toBe(
          "Only an admin can change tenant settings",
        );
      }
      // Not staff: reads nothing, even with a location set in the tenant.
      await become(tx, adminA);
      await setLocation(tx, 45.1449, 17.2545);
      expect(await locationAs(tx, claimsFor("owner1"))).toBeNull();
      expect(await locationAs(tx, technicianA)).toEqual({ latitude: 45.1449, longitude: 17.2545 });
    });
  });

  it("refuses a half location and coordinates out of range", async () => {
    await asOwner(pg, async (tx) => {
      await become(tx, adminA);
      for (const [latitude, longitude] of [
        [45.1449, null],
        [null, 17.2545],
      ] as const) {
        expect(await attempt(tx, () => setLocation(tx, latitude, longitude))).toBe(
          "Latitude and longitude go together",
        );
      }
      for (const [latitude, longitude] of [
        [90.000001, 17],
        [-91, 17],
        [45, 180.5],
        [45, -181],
        ["NaN", 17],
        [45, "NaN"],
      ] as const) {
        expect(await attempt(tx, () => setLocation(tx, latitude, longitude))).toBe(
          "The location is not valid",
        );
      }
      expect(await setLocation(tx, -90, 180)).toEqual({ latitude: -90, longitude: 180 });
    });
  });

  it("other settings are left as they were", async () => {
    await asOwner(pg, async (tx) => {
      await tx.query(
        'update tenant set settings = settings || \'{"autoPublishCleanReports": true, "phones": {"office": "051 123 456"}}\' where id = $1',
        [tenantA],
      );
      await become(tx, adminA);
      await setLocation(tx, 45.1449, 17.2545);
      await tx.exec("reset role");
      const settings = await one<{ settings: Record<string, unknown> }>(
        tx,
        "select settings from tenant where id = $1",
        [tenantA],
      );
      expect(settings.settings).toEqual({
        autoPublishCleanReports: true,
        phones: { office: "051 123 456" },
        officeLocation: { latitude: 45.1449, longitude: 17.2545 },
      });
    });
  });

  it("users cannot write the setting directly", async () => {
    await asOwner(pg, async (tx) => {
      await become(tx, adminA);
      const result = await attempt(tx, () =>
        tx.query(
          'update tenant set settings = settings || \'{"officeLocation": {"latitude": 1, "longitude": 1}}\' where id = $1',
          [tenantA],
        ),
      );
      await tx.exec("reset role");
      const settings = await one<{ settings: Record<string, unknown> }>(
        tx,
        "select settings from tenant where id = $1",
        [tenantA],
      );
      // Either refused or no row visible to update: the setting is unchanged.
      expect(result === "ok" || /permission denied/.test(result)).toBe(true);
      expect(settings.settings).not.toHaveProperty("officeLocation");
    });
  });
});
