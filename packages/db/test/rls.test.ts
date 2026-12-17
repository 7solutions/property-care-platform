import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  customers,
  memberships,
  people,
  seed,
  tenantA,
  tenantB,
  type Person,
} from "./fixtures";
import { asOwner, asService, asUser, createTestDb, rows } from "./harness";

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();
const visible = (person: Person, table: string) =>
  asUser(pg, claimsFor(person), async (tx) =>
    ids(await rows<{ id: string }>(tx, `select id from ${table}`)),
  );

describe("tenant", () => {
  it("each user sees only their own tenant", async () => {
    expect(await visible("adminA", "tenant")).toEqual([tenantA]);
    expect(await visible("owner1", "tenant")).toEqual([tenantA]);
    expect(await visible("ownerB", "tenant")).toEqual([tenantB]);
  });

  it("users cannot create or change tenants", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query("insert into tenant (id, tenant_id, name) values ($1, $1, 'X')", [
          crypto.randomUUID(),
        ]),
      ),
    ).rejects.toThrow();
    const updated = await asUser(pg, claimsFor("adminA"), async (tx) => {
      try {
        return (await tx.query("update tenant set name = 'Hacked'")).affectedRows ?? 0;
      } catch {
        return 0;
      }
    });
    expect(updated).toBe(0);
  });
});

describe("profiles", () => {
  it("admin and dispatcher see all profiles of their tenant only", async () => {
    const tenantAProfiles = Object.values(people)
      .filter((p) => p.tenant === tenantA)
      .map((p) => p.id)
      .sort();
    expect(await visible("adminA", "profiles")).toEqual(tenantAProfiles);
    expect(await visible("dispatcherA", "profiles")).toEqual(tenantAProfiles);
    expect(await visible("adminB", "profiles")).toEqual(
      [people.adminB.id, people.ownerB.id].sort(),
    );
  });

  it("technicians, owners and members see only their own profile", async () => {
    for (const person of ["technicianA", "owner1", "member1"] as const) {
      expect(await visible(person, "profiles")).toEqual([people[person].id]);
    }
  });

  it("a user can change their own name but not their role", async () => {
    // Since 0034 only through update_my_profile (test/technician-profile.test.ts has the rules).
    const name = await asUser(pg, claimsFor("owner1"), async (tx) => {
      await tx.query(`select public.update_my_profile('{"full_name":"New Name"}')`);
      return (
        await rows<{ full_name: string }>(tx, "select full_name from profiles where id = $1", [
          people.owner1.id,
        ])
      )[0]?.full_name;
    });
    expect(name).toBe("New Name");
    await expect(
      asUser(pg, claimsFor("owner1"), (tx) =>
        tx.query("update profiles set full_name = 'Direct' where id = $1", [people.owner1.id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(pg, claimsFor("owner1"), (tx) =>
        tx.query("update profiles set role = 'admin' where id = $1", [people.owner1.id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("update profiles set role = 'admin' where id = $1", [people.dispatcherA.id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("an admin can change roles in their tenant, and the change is audited", async () => {
    // Since 0019 only through change_staff_role (test/staff.test.ts has the rules).
    await asUser(pg, claimsFor("adminA"), async (tx) => {
      await tx.query("select public.change_staff_role($1, 'dispatcher')", [people.technicianA.id]);
      await tx.exec("reset role");
      const audit = await rows<{
        actor_id: string;
        old_values: unknown;
        new_values: unknown;
        tenant_id: string;
      }>(
        tx,
        "select actor_id, old_values, new_values, tenant_id from audit_log where object_type = 'profiles' and object_id = $1 and action = 'update'",
        [people.technicianA.id],
      );
      expect(audit).toEqual([
        {
          actor_id: people.adminA.id,
          old_values: { role: "technician" },
          new_values: { role: "dispatcher" },
          tenant_id: tenantA,
        },
      ]);
    });
  });

  it("an admin cannot touch profiles of another tenant", async () => {
    // Since 0034 no user updates profiles directly; update_my_profile changes only the own row.
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query("update profiles set full_name = 'X' where id = $1", [people.adminB.id]),
      ),
    ).rejects.toThrow(/permission denied/);
    const other = await asUser(pg, claimsFor("adminA"), async (tx) => {
      await tx.query(`select public.update_my_profile('{"full_name":"X"}')`);
      await tx.exec("reset role");
      return (
        await rows<{ full_name: string }>(tx, "select full_name from profiles where id = $1", [
          people.adminB.id,
        ])
      )[0]?.full_name;
    });
    expect(other).not.toBe("X");
  });

  it("nobody can move a profile to another tenant", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query("update profiles set tenant_id = $1 where id = $2", [
          tenantB,
          people.technicianA.id,
        ]),
      ),
    ).rejects.toThrow(/permission denied|cannot be changed/);
    await expect(
      asService(pg, (tx) =>
        tx.query("update profiles set tenant_id = $1 where id = $2", [
          tenantB,
          people.technicianA.id,
        ]),
      ),
    ).rejects.toThrow(/cannot be changed/);
  });
});

describe("customer", () => {
  it("office staff see every customer of their tenant only", async () => {
    expect(await visible("adminA", "customer")).toEqual([customers.c1.id, customers.c2.id].sort());
    expect(await visible("dispatcherA", "customer")).toEqual(
      [customers.c1.id, customers.c2.id].sort(),
    );
    expect(await visible("adminB", "customer")).toEqual([customers.cB.id]);
  });

  it("an owner or member sees only the customers they belong to", async () => {
    expect(await visible("owner1", "customer")).toEqual([customers.c1.id]);
    expect(await visible("member1", "customer")).toEqual([customers.c1.id]);
    expect(await visible("owner2", "customer")).toEqual([customers.c2.id]);
    expect(await visible("ownerB", "customer")).toEqual([customers.cB.id]);
  });

  it("technicians see no customers yet", async () => {
    expect(await visible("technicianA", "customer")).toEqual([]);
  });

  it("a token with the wrong tenant sees nothing, even for a real member", async () => {
    const forged = { sub: people.owner1.id, tenant_id: tenantB };
    expect(await asUser(pg, forged, async (tx) => rows(tx, "select id from customer"))).toEqual([]);
    expect(
      await asUser(pg, forged, async (tx) => rows(tx, "select id from customer_member")),
    ).toEqual([]);
  });

  it("a token without a tenant sees nothing", async () => {
    const noTenant = { sub: people.adminA.id, staff_role: "admin" };
    expect(await asUser(pg, noTenant, async (tx) => rows(tx, "select id from customer"))).toEqual(
      [],
    );
    expect(await asUser(pg, noTenant, async (tx) => rows(tx, "select id from profiles"))).toEqual(
      [],
    );
  });

  it("access ends when the membership is soft-deleted", async () => {
    await asOwner(pg, async (tx) => {
      await tx.query("update customer_member set deleted_at = now() where id = $1", [
        memberships.member1OfC1.id,
      ]);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claimsFor("member1")),
      ]);
      await tx.exec("set local role authenticated");
      expect(await rows(tx, "select id from customer")).toEqual([]);
    });
  });

  it("only office staff create and edit customers, within their tenant", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("insert into customer (tenant_id, name) values ($1, 'New')", [tenantA]);
      const res = await tx.query("update customer set notes = 'x' where id = $1", [
        customers.c1.id,
      ]);
      expect(res.affectedRows).toBe(1);
    });
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("insert into customer (tenant_id, name) values ($1, 'Other tenant')", [tenantB]),
      ),
    ).rejects.toThrow();
    for (const person of ["owner1", "member1", "technicianA"] as const) {
      await expect(
        asUser(pg, claimsFor(person), (tx) =>
          tx.query("insert into customer (tenant_id, name) values ($1, 'Nope')", [tenantA]),
        ),
      ).rejects.toThrow();
      await asUser(pg, claimsFor(person), async (tx) => {
        const res = await tx.query("update customer set notes = 'x' where id = $1", [
          customers.c1.id,
        ]);
        expect(res.affectedRows).toBe(0);
      });
    }
  });

  it("customers cannot be hard-deleted by users", async () => {
    await asUser(pg, claimsFor("adminA"), async (tx) => {
      try {
        const res = await tx.query("delete from customer where id = $1", [customers.c1.id]);
        expect(res.affectedRows).toBe(0);
      } catch (error) {
        expect(String(error)).toMatch(/permission denied/);
      }
    });
  });
});

describe("customer_member", () => {
  it("owners and members see the memberships of their customers only", async () => {
    const c1 = [memberships.owner1OfC1.id, memberships.member1OfC1.id].sort();
    expect(await visible("owner1", "customer_member")).toEqual(c1);
    expect(await visible("member1", "customer_member")).toEqual(c1);
    expect(await visible("owner2", "customer_member")).toEqual([memberships.owner2OfC2.id]);
  });

  it("a member cannot grant themselves the right to approve", async () => {
    await asUser(pg, claimsFor("member1"), async (tx) => {
      const res = await tx.query("update customer_member set can_approve = true where id = $1", [
        memberships.member1OfC1.id,
      ]);
      expect(res.affectedRows).toBe(0);
    });
  });

  it("an owner cannot add members yet (invitations come later)", async () => {
    await expect(
      asUser(pg, claimsFor("owner1"), (tx) =>
        tx.query(
          "insert into customer_member (tenant_id, customer_id, profile_id, role) values ($1, $2, $3, 'member')",
          [tenantA, customers.c1.id, people.owner2.id],
        ),
      ),
    ).rejects.toThrow();
  });

  it("the service role can write memberships and profiles (server-side admin code)", async () => {
    await asService(pg, async (tx) => {
      await tx.query(
        "insert into customer_member (tenant_id, customer_id, profile_id, role) values ($1, $2, $3, 'member')",
        [tenantA, customers.c2.id, people.member1.id],
      );
      const res = await tx.query("update profiles set full_name = 'Renamed' where id = $1", [
        people.member1.id,
      ]);
      expect(res.affectedRows).toBe(1);
    });
  });

  it("memberships cannot cross tenants, even for the service role", async () => {
    await expect(
      asService(pg, (tx) =>
        tx.query(
          "insert into customer_member (tenant_id, customer_id, profile_id, role) values ($1, $2, $3, 'member')",
          [tenantA, customers.c1.id, people.ownerB.id],
        ),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it("insert, update and delete of memberships are audited, including can_approve", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const inserted = await rows<{ id: string }>(
        tx,
        "insert into customer_member (tenant_id, customer_id, profile_id, role) values ($1, $2, $3, 'member') returning id",
        [tenantA, customers.c2.id, people.member1.id],
      );
      const memberId = inserted[0]!.id;
      await tx.query("update customer_member set can_approve = true where id = $1", [memberId]);
      await tx.exec("reset role");
      await tx.query("delete from customer_member where id = $1", [memberId]);

      const audit = await rows<{
        action: string;
        actor_id: string | null;
        old_values: { can_approve: boolean } | null;
        new_values: { can_approve: boolean } | null;
      }>(
        tx,
        "select action, actor_id, old_values, new_values from audit_log where object_type = 'customer_member' and object_id = $1 order by created_at, action",
        [memberId],
      );
      expect(audit.map((a) => a.action).sort()).toEqual(["delete", "insert", "update"]);
      const update = audit.find((a) => a.action === "update")!;
      expect(update.actor_id).toBe(people.dispatcherA.id);
      expect(update.old_values?.can_approve).toBe(false);
      expect(update.new_values?.can_approve).toBe(true);
      const deleted = audit.find((a) => a.action === "delete")!;
      expect(deleted.old_values?.can_approve).toBe(true);
      expect(deleted.new_values).toBeNull();
    });
  });
});

describe("audit_log", () => {
  const someAudit = async () =>
    asOwner(pg, async (tx) => {
      await tx.query("update profiles set role = 'dispatcher' where id = $1", [
        people.technicianA.id,
      ]);
      return rows<{ id: string }>(tx, "select id from audit_log limit 1");
    });

  it("only admins see audit rows, and only of their tenant", async () => {
    await asOwner(pg, async (tx) => {
      await tx.query("update profiles set role = 'dispatcher' where id = $1", [
        people.technicianA.id,
      ]);
      await tx.query("update profiles set role = 'technician' where id = $1", [people.ownerB.id]);
      const read = async (person: Person) => {
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claimsFor(person)),
        ]);
        await tx.exec("set local role authenticated");
        const result = await rows<{ tenant_id: string }>(tx, "select tenant_id from audit_log");
        await tx.exec("reset role");
        return result;
      };
      const forAdminA = await read("adminA");
      expect(forAdminA.length).toBeGreaterThan(0);
      expect(forAdminA.every((r) => r.tenant_id === tenantA)).toBe(true);
      expect(await read("dispatcherA")).toEqual([]);
      expect(await read("owner1")).toEqual([]);
      expect((await read("adminB")).every((r) => r.tenant_id === tenantB)).toBe(true);
    });
  });

  it("users cannot write, change or delete audit rows", async () => {
    expect((await someAudit()).length).toBe(1);
    for (const sql of [
      "insert into audit_log (tenant_id, object_type, object_id, action) values ($1, 'x', $1, 'insert')",
      "update audit_log set action = 'delete'",
      "delete from audit_log",
    ]) {
      await asUser(pg, claimsFor("adminA"), async (tx) => {
        await tx.exec("reset role");
        await tx.query("update profiles set role = 'dispatcher' where id = $1", [
          people.technicianA.id,
        ]);
        await tx.exec("set local role authenticated");
        try {
          const res = await tx.query(sql, sql.includes("$1") ? [tenantA] : []);
          expect(res.affectedRows ?? 0).toBe(0);
        } catch (error) {
          expect(String(error)).toMatch(/permission denied|row-level security/);
        }
      });
    }
  });

  it("even the service role and the owner cannot change or delete audit rows", async () => {
    for (const run of [asService, asOwner]) {
      for (const sql of [
        "update audit_log set action = 'delete'",
        "delete from audit_log",
        "truncate audit_log",
      ]) {
        await expect(
          run(pg, async (tx) => {
            await tx.exec("reset role");
            await tx.query("update profiles set role = 'dispatcher' where id = $1", [
              people.technicianA.id,
            ]);
            if (run === asService) await tx.exec("set local role service_role");
            await tx.query(sql);
          }),
        ).rejects.toThrow(/audit_log/);
      }
    }
  });
});

describe("custom access token hook", () => {
  const hook = (
    userId: string,
    claims: Record<string, unknown> = { sub: userId, role: "authenticated" },
  ) =>
    asOwner(pg, async (tx) => {
      await tx.exec("set local role supabase_auth_admin");
      const [result] = await rows<{ event: { claims: Record<string, unknown> } }>(
        tx,
        "select public.custom_access_token_hook($1::jsonb) as event",
        [JSON.stringify({ user_id: userId, claims })],
      );
      return result!.event.claims;
    });

  it("adds tenant_id and staff_role for staff", async () => {
    expect(await hook(people.dispatcherA.id)).toMatchObject({
      tenant_id: tenantA,
      staff_role: "dispatcher",
    });
  });

  it("adds only tenant_id for owners and members", async () => {
    const claims = await hook(people.owner1.id, { sub: people.owner1.id, staff_role: "admin" });
    expect(claims.tenant_id).toBe(tenantA);
    expect(claims).not.toHaveProperty("staff_role");
  });

  it("adds nothing for users without a profile", async () => {
    const claims = await hook(crypto.randomUUID(), { tenant_id: tenantA, staff_role: "admin" });
    expect(claims).not.toHaveProperty("tenant_id");
    expect(claims).not.toHaveProperty("staff_role");
  });

  it("cannot be called by logged-in users", async () => {
    await expect(
      asUser(pg, claimsFor("owner1"), (tx) =>
        tx.query("select public.custom_access_token_hook($1::jsonb)", [
          JSON.stringify({ user_id: people.owner1.id, claims: {} }),
        ]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("last active admin of a tenant", () => {
  // Tenant B has exactly one admin (adminB).
  const lastAdmin = /last active admin/i;

  it("cannot demote themselves", async () => {
    await expect(
      asUser(pg, claimsFor("adminB"), (tx) =>
        tx.query("select public.change_staff_role($1, 'dispatcher')", [people.adminB.id]),
      ),
    ).rejects.toThrow(/You cannot change your own role/);
  });

  it("cannot be demoted, soft-deleted or deleted, not even by the service role", async () => {
    for (const sql of [
      "update profiles set role = 'dispatcher' where id = $1",
      "update profiles set role = null where id = $1",
      "update profiles set deleted_at = now() where id = $1",
      "delete from profiles where id = $1",
    ]) {
      await expect(asService(pg, (tx) => tx.query(sql, [people.adminB.id]))).rejects.toThrow(
        lastAdmin,
      );
    }
  });

  it("cannot be removed by deleting the auth user", async () => {
    await expect(
      asOwner(pg, (tx) => tx.query("delete from auth.users where id = $1", [people.adminB.id])),
    ).rejects.toThrow(lastAdmin);
  });

  it("can be demoted by another admin once that admin exists (and has signed in)", async () => {
    await asOwner(pg, async (tx) => {
      await tx.query("update profiles set role = 'admin' where id = $1", [people.dispatcherA.id]);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claimsFor("dispatcherA")),
      ]);
      await tx.exec("set local role authenticated");
      await tx.query("select public.change_staff_role($1, 'dispatcher')", [people.adminA.id]);
      await tx.exec("reset role");
      const role = await rows<{ role: string }>(tx, "select role from profiles where id = $1", [
        people.adminA.id,
      ]);
      expect(role).toEqual([{ role: "dispatcher" }]);
    });
  });

  it("does not count a soft-deleted admin as the other admin", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await tx.query("update profiles set role = 'admin', deleted_at = now() where id = $1", [
          people.dispatcherA.id,
        ]);
        await tx.query("update profiles set role = 'dispatcher' where id = $1", [people.adminA.id]);
      }),
    ).rejects.toThrow(lastAdmin);
  });

  it("does not block changes to other admins' names", async () => {
    const name = await asUser(pg, claimsFor("adminB"), async (tx) => {
      await tx.query(`select public.update_my_profile('{"full_name":"Admin B"}')`);
      return (
        await rows<{ full_name: string }>(tx, "select full_name from profiles where id = $1", [
          people.adminB.id,
        ])
      )[0]?.full_name;
    });
    expect(name).toBe("Admin B");
  });
});

describe("soft-deleted customer", () => {
  const softDeleteC1 = (person: Person) =>
    asOwner(pg, async (tx) => {
      await tx.query("update customer set deleted_at = now() where id = $1", [customers.c1.id]);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claimsFor(person)),
      ]);
      await tx.exec("set local role authenticated");
      return {
        customers: ids(await rows<{ id: string }>(tx, "select id from customer")),
        memberships: ids(await rows<{ id: string }>(tx, "select id from customer_member")),
      };
    });

  it("is hidden from its owner and members, with their memberships", async () => {
    for (const person of ["owner1", "member1"] as const) {
      expect(await softDeleteC1(person)).toEqual({ customers: [], memberships: [] });
    }
  });

  it("stays visible to office staff", async () => {
    const seen = await softDeleteC1("dispatcherA");
    expect(seen.customers).toContain(customers.c1.id);
    expect(seen.memberships).toContain(memberships.owner1OfC1.id);
  });

  it("does not affect other customers", async () => {
    expect((await softDeleteC1("owner2")).customers).toEqual([customers.c2.id]);
  });
});
