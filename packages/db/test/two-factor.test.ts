import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimsFor, customers, memberships, people, seed, tenantA, type Person } from "./fixtures";
import { asOwner, asService, asUser, createTestDb, rows, type Aal, type Claims } from "./harness";

// Staff access requires a two-factor session (aal2) in the database, not only in the portal,
// so a stolen password alone gives no office data even through the Supabase API (rule 3).
// Owners and members stay at aal1: the mobile app has no two-factor login yet.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();
const visibleWith = (claims: Claims, table: string) =>
  asUser(pg, claims, async (tx) => ids(await rows<{ id: string }>(tx, `select id from ${table}`)));
const visible = (person: Person, aal: Aal, table: string) =>
  visibleWith(claimsFor(person, aal), table);

const tenantACustomers = [customers.c1.id, customers.c2.id].sort();
const tenantAMemberships = [
  memberships.owner1OfC1.id,
  memberships.member1OfC1.id,
  memberships.owner2OfC2.id,
].sort();

describe("staff at aal1 (password only)", () => {
  it("see only their own profile", async () => {
    expect(await visible("adminA", "aal1", "profiles")).toEqual([people.adminA.id]);
    expect(await visible("dispatcherA", "aal1", "profiles")).toEqual([people.dispatcherA.id]);
    expect(await visible("technicianA", "aal1", "profiles")).toEqual([people.technicianA.id]);
  });

  it("see no customers and no memberships", async () => {
    for (const person of ["adminA", "dispatcherA"] as const) {
      expect(await visible(person, "aal1", "customer")).toEqual([]);
      expect(await visible(person, "aal1", "customer_member")).toEqual([]);
    }
  });

  it("see no audit rows", async () => {
    const seen = await asUser(pg, claimsFor("adminA", "aal1"), async (tx) => {
      await tx.exec("reset role");
      await tx.query(
        "insert into audit_log (tenant_id, object_type, object_id, action) values ($1, 'profiles', $2, 'update')",
        [tenantA, people.owner1.id],
      );
      await tx.exec("set local role authenticated");
      return (await rows(tx, "select id from audit_log")).length;
    });
    expect(seen).toBe(0);
  });

  it("cannot create or edit customers", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA", "aal1"), (tx) =>
        tx.query("insert into customer (tenant_id, name) values ($1, 'New')", [tenantA]),
      ),
    ).rejects.toThrow(/row-level security/);
    const updated = await asUser(pg, claimsFor("adminA", "aal1"), async (tx) => {
      return (await tx.query("update customer set name = 'Changed'")).affectedRows ?? 0;
    });
    expect(updated).toBe(0);
  });

  it("cannot change roles", async () => {
    await expect(
      asUser(pg, claimsFor("adminA", "aal1"), (tx) =>
        tx.query("select public.change_staff_role($1, 'dispatcher')", [people.dispatcherA.id]),
      ),
    ).rejects.toThrow(/Only an admin can manage staff/);
  });

  it("cannot change their own profile; they can still read it (changed by 0034)", async () => {
    // Before 0034 staff could rename themselves with a password alone. No screen used it; since
    // 0034 the own profile changes only through update_my_profile, which needs aal2 for staff.
    await expect(
      asUser(pg, claimsFor("adminA", "aal1"), (tx) =>
        tx.query(`select public.update_my_profile('{"full_name":"Renamed"}')`),
      ),
    ).rejects.toThrow(/Not allowed/);
    const name = await asUser(
      pg,
      claimsFor("adminA", "aal1"),
      async (tx) =>
        (
          await rows<{ full_name: string }>(tx, "select full_name from profiles where id = $1", [
            people.adminA.id,
          ])
        )[0]?.full_name,
    );
    expect(name).toBeTruthy();
  });

  it("a token without aal counts as aal1", async () => {
    const { aal: _aal, ...withoutAal } = claimsFor("adminA");
    expect(await visibleWith(withoutAal, "customer")).toEqual([]);
    expect(await visibleWith(withoutAal, "profiles")).toEqual([people.adminA.id]);
  });
});

describe("staff at aal2 (two-factor verified)", () => {
  it("admin and dispatcher see their tenant's profiles, customers and memberships", async () => {
    for (const person of ["adminA", "dispatcherA"] as const) {
      expect(await visible(person, "aal2", "customer")).toEqual(tenantACustomers);
      expect(await visible(person, "aal2", "customer_member")).toEqual(tenantAMemberships);
      expect((await visible(person, "aal2", "profiles")).length).toBe(
        Object.values(people).filter((p) => p.tenant === tenantA).length,
      );
    }
  });

  it("dispatcher can create a customer", async () => {
    const created = await asUser(pg, claimsFor("dispatcherA", "aal2"), async (tx) => {
      await tx.query("insert into customer (tenant_id, name) values ($1, 'New')", [tenantA]);
      return (await rows(tx, "select id from customer where name = 'New'")).length;
    });
    expect(created).toBe(1);
  });
});

describe("owners and members at aal1", () => {
  it("see their customers and those customers' memberships", async () => {
    expect(await visible("owner1", "aal1", "customer")).toEqual([customers.c1.id]);
    expect(await visible("member1", "aal1", "customer")).toEqual([customers.c1.id]);
    expect(await visible("owner2", "aal1", "customer")).toEqual([customers.c2.id]);
    expect(await visible("owner1", "aal1", "customer_member")).toEqual(
      [memberships.owner1OfC1.id, memberships.member1OfC1.id].sort(),
    );
  });

  it("see their own profile", async () => {
    expect(await visible("owner1", "aal1", "profiles")).toEqual([people.owner1.id]);
  });
});

describe("app.log_mfa_reset", () => {
  const factorId = "00000000-0000-4000-8000-000000000901";
  const log = (target: string, actor: string, factors: string[] = [factorId]) =>
    `select app.log_mfa_reset('${target}', '${actor}', array[${factors.map((f) => `'${f}'`).join(",")}]::uuid[])`;

  it("lets the service role record a reset by an admin, readable by the tenant's admins", async () => {
    const audit = await asService(pg, async (tx) => {
      await tx.query(log(people.dispatcherA.id, people.adminA.id));
      // Read back as the tenant's admin (aal2), through RLS.
      await tx.exec("reset role");
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ role: "authenticated", ...claimsFor("adminA", "aal2") }),
      ]);
      await tx.exec("set local role authenticated");
      return rows<{
        tenant_id: string;
        actor_id: string;
        object_type: string;
        object_id: string;
        action: string;
        old_values: unknown;
        new_values: unknown;
      }>(
        tx,
        "select tenant_id, actor_id, object_type, object_id, action, old_values, new_values from audit_log where object_id = $1 and new_values ? 'mfa_reset'",
        [people.dispatcherA.id],
      );
    });
    expect(audit).toEqual([
      {
        tenant_id: tenantA,
        actor_id: people.adminA.id,
        object_type: "profiles",
        object_id: people.dispatcherA.id,
        action: "update",
        old_values: { mfa_factor_ids: [factorId] },
        new_values: { mfa_reset: true },
      },
    ]);
  });

  it("cannot be called by logged-in users, not even an admin at aal2", async () => {
    await expect(
      asUser(pg, claimsFor("adminA", "aal2"), (tx) =>
        tx.query(log(people.dispatcherA.id, people.adminA.id)),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("refuses an actor who is not an active admin", async () => {
    await expect(
      asService(pg, (tx) => tx.query(log(people.technicianA.id, people.dispatcherA.id))),
    ).rejects.toThrow(/active admin/);
    await expect(
      asService(pg, async (tx) => {
        await tx.query("update profiles set deleted_at = now() where id = $1", [people.adminB.id]);
        return tx.query(log(people.ownerB.id, people.adminB.id));
      }),
    ).rejects.toThrow();
  });

  it("refuses a target in another tenant, a missing target and the admin themselves", async () => {
    await expect(
      asService(pg, (tx) => tx.query(log(people.ownerB.id, people.adminA.id))),
    ).rejects.toThrow(/same tenant/);
    await expect(
      asService(pg, (tx) =>
        tx.query(log("00000000-0000-4000-8000-000000000999", people.adminA.id)),
      ),
    ).rejects.toThrow(/same tenant/);
    await expect(
      asService(pg, (tx) => tx.query(log(people.adminA.id, people.adminA.id))),
    ).rejects.toThrow(/own/);
  });

  it("requires at least one factor", async () => {
    await expect(
      asService(pg, (tx) => tx.query(log(people.dispatcherA.id, people.adminA.id, []))),
    ).rejects.toThrow(/factor/);
  });

  // The Supabase API exposes only the public schema; app stays private.
  describe("public.log_mfa_reset (API entry point)", () => {
    const call = (target: string) =>
      `select public.log_mfa_reset('${target}', '${people.adminA.id}', array['${factorId}']::uuid[])`;

    it("can be called by the service role", async () => {
      const written = await asService(pg, async (tx) => {
        await tx.query(call(people.dispatcherA.id));
        await tx.exec("reset role");
        return (await rows(tx, "select id from audit_log where new_values ? 'mfa_reset'")).length;
      });
      expect(written).toBe(1);
    });

    it("cannot be called by logged-in users or anonymous visitors", async () => {
      await expect(
        asUser(pg, claimsFor("adminA", "aal2"), (tx) => tx.query(call(people.dispatcherA.id))),
      ).rejects.toThrow(/permission denied/);
      await expect(
        asOwner(pg, async (tx) => {
          await tx.exec("set local role anon");
          return tx.query(call(people.dispatcherA.id));
        }),
      ).rejects.toThrow(/permission denied/);
    });

    it("keeps every check of app.log_mfa_reset", async () => {
      await expect(asService(pg, (tx) => tx.query(call(people.ownerB.id)))).rejects.toThrow(
        /same tenant/,
      );
    });
  });
});
