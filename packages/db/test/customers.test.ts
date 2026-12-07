import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimsFor, customers, memberships, people, seed, tenantA, type Person } from "./fixtures";
import { asOwner, asService, asUser, createTestDb, rows } from "./harness";

// Customers and family members (docs/fsd.md §5 B, AP-10 to AP-12), on top of rls.test.ts.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

type AuditRow = {
  action: string;
  actor_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
};

const customerAudit = async (tx: Transaction, customerId: string) => {
  await tx.exec("reset role");
  // actor_id is null for the fixture inserts (migration owner, no token): only the test's changes.
  return rows<AuditRow>(
    tx,
    "select action, actor_id, old_values, new_values from audit_log where object_type = 'customer' and object_id = $1 and actor_id is not null order by created_at",
    [customerId],
  );
};

const softDelete = (person: Person) =>
  asUser(pg, claimsFor(person), (tx) =>
    tx.query("update customer set deleted_at = now() where id = $1", [customers.c1.id]),
  );

describe("soft-deleting a customer", () => {
  it("is for admins only", async () => {
    await expect(softDelete("dispatcherA")).rejects.toThrow(/Only an admin/);
    await asUser(pg, claimsFor("adminA"), async (tx) => {
      const res = await tx.query("update customer set deleted_at = now() where id = $1", [
        customers.c1.id,
      ]);
      expect(res.affectedRows).toBe(1);
    });
  });

  it("restoring is for admins only too", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        await tx.query("update customer set deleted_at = now() where id = $1", [customers.c1.id]);
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claimsFor("dispatcherA")),
        ]);
        await tx.exec("set local role authenticated");
        await tx.query("update customer set deleted_at = null where id = $1", [customers.c1.id]);
      }),
    ).rejects.toThrow(/Only an admin/);
  });

  it("is not possible for an admin without two-factor login", async () => {
    await asUser(pg, claimsFor("adminA", "aal1"), async (tx) => {
      const res = await tx.query("update customer set deleted_at = now() where id = $1", [
        customers.c1.id,
      ]);
      expect(res.affectedRows).toBe(0);
    });
  });

  it("is possible for trusted server code (service role)", async () => {
    await asService(pg, async (tx) => {
      const res = await tx.query("update customer set deleted_at = now() where id = $1", [
        customers.c1.id,
      ]);
      expect(res.affectedRows).toBe(1);
    });
  });

  it("is written to the audit log", async () => {
    await asUser(pg, claimsFor("adminA"), async (tx) => {
      await tx.query("update customer set deleted_at = now() where id = $1", [customers.c1.id]);
      const audit = await customerAudit(tx, customers.c1.id);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: "update", actor_id: people.adminA.id });
      expect(audit[0]!.old_values).toEqual({ deleted_at: null });
      expect(audit[0]!.new_values?.deleted_at).toEqual(expect.any(String));
    });
  });
});

describe("customer status (rule 7)", () => {
  it("the initial status of a new customer is audited", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const [created] = await rows<{ id: string }>(
        tx,
        "insert into customer (tenant_id, name, status) values ($1, 'New', 'active') returning id",
        [tenantA],
      );
      expect(await customerAudit(tx, created!.id)).toEqual([
        {
          action: "insert",
          actor_id: people.dispatcherA.id,
          old_values: null,
          new_values: { status: "active", deleted_at: null },
        },
      ]);
    });
  });

  it("a status change is audited with old and new value", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("update customer set status = 'paused' where id = $1", [customers.c2.id]);
      expect(await customerAudit(tx, customers.c2.id)).toEqual([
        {
          action: "update",
          actor_id: people.dispatcherA.id,
          old_values: { status: "lead" },
          new_values: { status: "paused" },
        },
      ]);
    });
  });

  it("other edits are not audited", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query(
        "update customer set notes = 'Calls after 18:00', phone = '+49 1' where id = $1",
        [customers.c2.id],
      );
      expect(await customerAudit(tx, customers.c2.id)).toEqual([]);
    });
  });
});

describe("customer search text", () => {
  it("covers name, email, phone and WhatsApp, and follows edits", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query(
        "update customer set email = 'milan@example.com', phone = '+49 170 1', whatsapp = '+387 65 2' where id = $1",
        [customers.c1.id],
      );
      const found = async (pattern: string) =>
        (
          await rows<{ id: string }>(tx, "select id from customer where search_text ilike $1", [
            `%${pattern}%`,
          ])
        ).map((r) => r.id);
      expect(await found("customer one")).toEqual([customers.c1.id]);
      expect(await found("MILAN@")).toEqual([customers.c1.id]);
      expect(await found("170 1")).toEqual([customers.c1.id]);
      expect(await found("387 65")).toEqual([customers.c1.id]);
    });
  });

  it("is stored without Bosnian diacritics, so 'jovanovic' finds 'Jovanović'", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("update customer set name = 'Đurić Čolić Šećerović Žabić' where id = $1", [
        customers.c1.id,
      ]);
      const [row] = await rows<{ search_text: string }>(
        tx,
        "select search_text from customer where id = $1",
        [customers.c1.id],
      );
      expect(row!.search_text).toMatch(/^Duric Colic Secerovic Zabic /);
    });
  });

  it("cannot be written directly", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("update customer set search_text = 'x' where id = $1", [customers.c1.id]),
      ),
    ).rejects.toThrow(/can only be updated to DEFAULT|permission denied/);
  });
});

describe("family members (AP-12)", () => {
  it("owners and members do not see removed members of their customer", async () => {
    const seen = (person: Person) =>
      asOwner(pg, async (tx) => {
        await tx.query("update customer_member set deleted_at = now() where id = $1", [
          memberships.member1OfC1.id,
        ]);
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claimsFor(person)),
        ]);
        await tx.exec("set local role authenticated");
        return (await rows<{ id: string }>(tx, "select id from customer_member")).map((r) => r.id);
      });
    expect(await seen("owner1")).toEqual([memberships.owner1OfC1.id]);
    expect((await seen("dispatcherA")).sort()).toContain(memberships.member1OfC1.id);
  });

  it("an owner always has the approval right", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query("update customer_member set can_approve = false where id = $1", [
          memberships.owner1OfC1.id,
        ]),
      ),
    ).rejects.toThrow(/customer_member_owner_can_approve/);
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) =>
        tx.query(
          "insert into customer_member (tenant_id, customer_id, profile_id, role, can_approve) values ($1, $2, $3, 'owner', false)",
          [tenantA, customers.c2.id, people.member1.id],
        ),
      ),
    ).rejects.toThrow(/customer_member_owner_can_approve/);
  });

  it("office staff grant and remove a member's approval right, and remove members", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      const grant = await tx.query("update customer_member set can_approve = true where id = $1", [
        memberships.member1OfC1.id,
      ]);
      expect(grant.affectedRows).toBe(1);
      const remove = await tx.query("update customer_member set deleted_at = now() where id = $1", [
        memberships.member1OfC1.id,
      ]);
      expect(remove.affectedRows).toBe(1);
    });
  });

  it("office staff without two-factor login cannot change memberships", async () => {
    await asUser(pg, claimsFor("dispatcherA", "aal1"), async (tx) => {
      const res = await tx.query("update customer_member set can_approve = true where id = $1", [
        memberships.member1OfC1.id,
      ]);
      expect(res.affectedRows).toBe(0);
    });
  });

  it("a removed member can be added again", async () => {
    await asUser(pg, claimsFor("dispatcherA"), async (tx) => {
      await tx.query("update customer_member set deleted_at = now() where id = $1", [
        memberships.member1OfC1.id,
      ]);
      await tx.query(
        "insert into customer_member (tenant_id, customer_id, profile_id, role) values ($1, $2, $3, 'member')",
        [tenantA, customers.c1.id, people.member1.id],
      );
    });
  });

  it("the service role creates the profile of a new member (server code)", async () => {
    await asOwner(pg, async (tx) => {
      const id = crypto.randomUUID();
      await tx.query("insert into auth.users (id, email) values ($1, 'new@example.test')", [id]);
      await tx.exec("set local role service_role");
      await tx.query(
        "insert into profiles (id, tenant_id, full_name, email) values ($1, $2, 'New Member', 'new@example.test')",
        [id, tenantA],
      );
      await tx.exec("reset role");
      const audit = await rows(tx, "select 1 from audit_log where object_id = $1", [id]);
      expect(audit).toEqual([]);
    });
  });

  it("office staff cannot create profiles themselves", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), async (tx) => {
        await tx.exec("reset role");
        const id = crypto.randomUUID();
        await tx.query("insert into auth.users (id, email) values ($1, 'x@example.test')", [id]);
        await tx.exec("set local role authenticated");
        await tx.query(
          "insert into profiles (id, tenant_id, full_name, email) values ($1, $2, 'X', 'x@example.test')",
          [id, tenantA],
        );
      }),
    ).rejects.toThrow(/permission denied|row-level security/);
  });
});
