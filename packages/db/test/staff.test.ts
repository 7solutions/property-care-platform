import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  customers,
  people,
  seed,
  seedCatalog,
  seedProperties,
  seedWorkOrders,
  technicians,
  tenantA,
  tenantB,
  type Person,
} from "./fixtures";
import { asOwner, asUser, become, becomeService, createTestDb, rows, type Claims } from "./harness";

// Staff management (docs/fsd.md §3, AP-112; decisions of 2026-12-08). Only admins invite, change
// roles and remove staff of their own tenant. A staff profile is attached only to an account the
// invite flow has just created. Removal takes effect at once: the RLS helpers read the caller's
// profile, not only the token. The last-admin rule, and the "active" status, count only admins
// with a password and a verified TOTP factor who are neither banned nor removed.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
  await seedWorkOrders(pg);
}, 120_000);

afterAll(async () => {
  await pg.close();
});

async function one<T>(tx: Transaction, sql: string, params: unknown[] = []): Promise<T> {
  const result = await rows<T>(tx, sql, params);
  if (result.length !== 1) throw new Error(`expected one row, got ${result.length}`);
  return result[0] as T;
}

type Fresh = {
  email?: string;
  createdAt?: string;
  invitedAt?: string | null;
  lastSignInAt?: string | null;
  confirmedAt?: string | null;
};

/** An auth account as the invite flow creates it (as the migration owner, like Supabase's API). */
async function freshAccount(tx: Transaction, options: Fresh = {}) {
  const id = crypto.randomUUID();
  const email = options.email ?? `new-${id.slice(0, 8)}@example.test`;
  await tx.query(
    "insert into auth.users (id, email, created_at, invited_at, last_sign_in_at, email_confirmed_at, encrypted_password) values ($1, $2, coalesce($3::timestamptz, now()), $4, $5, $6, $7)",
    [
      id,
      email,
      options.createdAt ?? null,
      options.invitedAt === undefined ? new Date().toISOString() : options.invitedAt,
      options.lastSignInAt ?? null,
      options.confirmedAt ?? null,
      // As Supabase's createUser without a password: a random hash nobody knows.
      `$2a$10$random-initial-${id}`,
    ],
  );
  return { id, email };
}

const createProfile = (tx: Transaction, id: string, email: string, role = "dispatcher") =>
  tx.query("select public.create_staff_profile($1, $2, $3, $4)", [id, "Nova Osoba", email, role]);

const staffList = (person: Person, aal?: "aal1" | "aal2") =>
  asUser(pg, claimsFor(person, aal), (tx) =>
    rows<Record<string, unknown>>(tx, "select * from public.staff_list() order by email"),
  );

describe("staff list", () => {
  it("admins see their own tenant's staff: name, email, role, status and last login only", async () => {
    const list = await staffList("adminA");
    expect(Object.keys(list[0] ?? {}).sort()).toEqual([
      "email",
      "full_name",
      "id",
      "last_sign_in_at",
      "role",
      "status",
    ]);
    const ids = list.map((row) => row.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        people.adminA.id,
        people.dispatcherA.id,
        people.technicianA.id,
        technicians.technician2.id,
      ]),
    );
    // Not owners or members, not another tenant's staff.
    for (const excluded of [
      people.owner1.id,
      people.member1.id,
      people.adminB.id,
      technicians.technicianB.id,
    ]) {
      expect(ids).not.toContain(excluded);
    }
    const byId = new Map(list.map((row) => [row.id, row]));
    expect(byId.get(people.dispatcherA.id)?.status).toBe("active");
    expect(byId.get(technicians.retired.id)?.status).toBe("removed");
    // seedWorkOrders creates technicians that never signed in and were never invited.
    expect(byId.get(technicians.technician2.id)?.status).toBe("no_access");
  });

  it("an invited account that has not signed in is 'invited'", async () => {
    const status = await asOwner(pg, async (tx) => {
      const account = await freshAccount(tx);
      await become(tx, claimsFor("adminA"));
      await createProfile(tx, account.id, account.email);
      return (
        await one<{ status: string }>(tx, "select status from public.staff_list() where id = $1", [
          account.id,
        ])
      ).status;
    });
    expect(status).toBe("invited");
  });

  it("dispatchers, admins without two-factor login and owners get nothing", async () => {
    expect(await staffList("dispatcherA")).toEqual([]);
    expect(await staffList("adminA", "aal1")).toEqual([]);
    expect(await staffList("owner1")).toEqual([]);
  });

  it("tenant B's admin sees only tenant B", async () => {
    const ids = (await staffList("adminB")).map((row) => row.id).sort();
    expect(ids).toEqual([people.adminB.id, technicians.technicianB.id].sort());
  });
});

describe("is an email already in use (checked before an invite is sent)", () => {
  const inUse = (person: Person, email: string) =>
    asUser(
      pg,
      claimsFor(person),
      async (tx) =>
        (await one<{ used: boolean }>(tx, "select public.staff_email_in_use($1) as used", [email]))
          .used,
    );

  it("any account counts: an owner, another tenant's staff, any case", async () => {
    expect(await inUse("adminA", "owner1@example.test")).toBe(true);
    expect(await inUse("adminA", "OWNER1@Example.TEST")).toBe(true);
    expect(await inUse("adminA", "adminB@example.test")).toBe(true);
    expect(await inUse("adminA", "nobody@example.test")).toBe(false);
  });

  it("an auth account without any profile counts too (an unfinished invite, a half-created owner)", async () => {
    const used = await asOwner(pg, async (tx) => {
      const account = await freshAccount(tx, { email: "orphan@example.test" });
      await become(tx, claimsFor("adminA"));
      return (
        await one<{ used: boolean }>(tx, "select public.staff_email_in_use($1) as used", [
          account.email.toUpperCase(),
        ])
      ).used;
    });
    expect(used).toBe(true);
  });

  it("admins only", async () => {
    await expect(inUse("dispatcherA", "nobody@example.test")).rejects.toThrow(
      /Only an admin can manage staff/,
    );
  });
});

describe("create_staff_profile: only an account the invite flow has just created", () => {
  it("creates the profile in the admin's tenant with the role, audited with the admin as actor", async () => {
    const result = await asOwner(pg, async (tx) => {
      const account = await freshAccount(tx, { email: "Ana.Nova@Example.test" });
      await become(tx, claimsFor("adminA"));
      await tx.query("select public.create_staff_profile($1, $2, $3, $4)", [
        account.id,
        "  Ana Nova  ",
        "ana.nova@example.test",
        "technician",
      ]);
      await tx.exec("reset role");
      const profile = await one<Record<string, unknown>>(
        tx,
        "select tenant_id, full_name, email, role, deleted_at from profiles where id = $1",
        [account.id],
      );
      const audit = await rows(
        tx,
        "select actor_id, action, new_values from audit_log where object_type = 'profiles' and object_id = $1",
        [account.id],
      );
      return { profile, audit };
    });
    expect(result.profile).toEqual({
      tenant_id: tenantA,
      full_name: "Ana Nova",
      email: "ana.nova@example.test",
      role: "technician",
      deleted_at: null,
    });
    expect(result.audit).toEqual([
      { actor_id: people.adminA.id, action: "insert", new_values: { role: "technician" } },
    ]);
  });

  it("tenant B's admin creates in tenant B: the tenant always comes from the caller", async () => {
    const tenant = await asOwner(pg, async (tx) => {
      const account = await freshAccount(tx);
      await become(tx, claimsFor("adminB"));
      await createProfile(tx, account.id, account.email);
      await tx.exec("reset role");
      return (
        await one<{ tenant_id: string }>(tx, "select tenant_id from profiles where id = $1", [
          account.id,
        ])
      ).tenant_id;
    });
    expect(tenant).toBe(tenantB);
  });

  const refused = async (
    person: Person,
    setup: (tx: Transaction) => Promise<{ id: string; email: string }>,
    message: RegExp,
  ) =>
    expect(
      asOwner(pg, async (tx) => {
        const account = await setup(tx);
        await become(tx, claimsFor(person));
        await createProfile(tx, account.id, account.email);
      }),
    ).rejects.toThrow(message);

  const notThisFlow = /This account cannot get a staff profile/;

  it("refused for an owner's account (it already has a profile and a membership)", async () => {
    await refused(
      "adminA",
      async () => ({ id: people.owner1.id, email: "owner1@example.test" }),
      notThisFlow,
    );
  });

  it("refused for another tenant's staff account", async () => {
    await refused(
      "adminA",
      async () => ({ id: people.adminB.id, email: "adminB@example.test" }),
      notThisFlow,
    );
    await refused(
      "adminA",
      async () => ({ id: technicians.technicianB.id, email: "technicianB@example.test" }),
      notThisFlow,
    );
  });

  it("refused for an account without a profile that has signed in, is confirmed, is old, or another email", async () => {
    await refused(
      "adminA",
      (tx) => freshAccount(tx, { lastSignInAt: new Date().toISOString() }),
      notThisFlow,
    );
    await refused(
      "adminA",
      (tx) => freshAccount(tx, { confirmedAt: new Date().toISOString() }),
      notThisFlow,
    );
    await refused(
      "adminA",
      (tx) => freshAccount(tx, { createdAt: new Date(Date.now() - 11 * 60_000).toISOString() }),
      notThisFlow,
    );
    await refused(
      "adminA",
      async (tx) => ({ ...(await freshAccount(tx)), email: "someone-else@example.test" }),
      notThisFlow,
    );
    await refused(
      "adminA",
      async () => ({ id: crypto.randomUUID(), email: "ghost@example.test" }),
      notThisFlow,
    );
  });

  it("refused for an account without a profile but with a membership row", async () => {
    // Memberships point at profiles, so this cannot happen through the schema; the function checks
    // anyway. Prove the check by removing the profile of an owner with a membership.
    await expect(
      asOwner(pg, async (tx) => {
        const account = await freshAccount(tx);
        await tx.query(
          "insert into profiles (id, tenant_id, full_name, email) values ($1, $2, 'X', $3)",
          [account.id, tenantA, account.email],
        );
        await tx.query(
          "insert into customer_member (tenant_id, customer_id, profile_id, role) values ($1, $2, $3, 'member')",
          [tenantA, customers.c1.id, account.id],
        );
        await become(tx, claimsFor("adminA"));
        await createProfile(tx, account.id, account.email);
      }),
    ).rejects.toThrow(notThisFlow);
  });

  it("refused for dispatchers, admins without two-factor login, owners and the service role path without a caller", async () => {
    for (const [person, aal] of [
      ["dispatcherA", "aal2"],
      ["adminA", "aal1"],
      ["owner1", "aal1"],
    ] as const) {
      await expect(
        asOwner(pg, async (tx) => {
          const account = await freshAccount(tx);
          await become(tx, claimsFor(person, aal));
          await createProfile(tx, account.id, account.email);
        }),
        `${person} ${aal}`,
      ).rejects.toThrow(/Only an admin can manage staff/);
    }
    await expect(
      asOwner(pg, async (tx) => {
        const account = await freshAccount(tx);
        await becomeService(tx);
        await createProfile(tx, account.id, account.email);
      }),
    ).rejects.toThrow(/Only an admin can manage staff|permission denied/);
  });
});

describe("change_staff_role", () => {
  const change = (tx: Transaction, id: string, role: string) =>
    tx.query("select public.change_staff_role($1, $2)", [id, role]);

  it("an admin changes a role; audited with the admin as actor", async () => {
    const audit = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      await change(tx, people.dispatcherA.id, "admin");
      await tx.exec("reset role");
      return rows(
        tx,
        "select actor_id, old_values, new_values from audit_log where object_id = $1 and action = 'update'",
        [people.dispatcherA.id],
      );
    });
    expect(audit).toEqual([
      {
        actor_id: people.adminA.id,
        old_values: { role: "dispatcher" },
        new_values: { role: "admin" },
      },
    ]);
  });

  it("the new role applies at once, even with a token that still says the old one", async () => {
    const seen = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      await change(tx, people.dispatcherA.id, "technician");
      await become(tx, claimsFor("dispatcherA"));
      const role = await one<{ role: string | null }>(tx, "select app.staff_role() as role");
      const visible = await rows(tx, "select id from customer");
      return { role: role.role, customers: visible.length };
    });
    expect(seen).toEqual({ role: "technician", customers: 0 });
  });

  it("not by dispatchers, not your own role, not another tenant's staff, not owners", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) => change(tx, people.technicianA.id, "dispatcher")),
    ).rejects.toThrow(/Only an admin can manage staff/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => change(tx, people.adminA.id, "dispatcher")),
    ).rejects.toThrow(/You cannot change your own role/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => change(tx, technicians.technicianB.id, "dispatcher")),
    ).rejects.toThrow(/Staff member not found/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => change(tx, people.owner1.id, "dispatcher")),
    ).rejects.toThrow(/Staff member not found/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => change(tx, technicians.retired.id, "dispatcher")),
    ).rejects.toThrow(/Staff member not found/);
  });

  it("a technician with open work orders keeps the role until they are reassigned", async () => {
    // technicianA has wo1, a scheduled visit.
    const error = await asUser(pg, claimsFor("adminA"), (tx) =>
      change(tx, people.technicianA.id, "dispatcher"),
    ).catch((e: unknown) => e as { code?: string; message: string; detail?: string });
    expect(error).toMatchObject({ code: "55000", message: "The technician has open work orders" });
    expect(JSON.parse((error as { detail: string }).detail)).toEqual({ openOrders: 1 });
  });

  it("the role column cannot be updated directly any more", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query("update profiles set role = 'admin' where id = $1", [people.dispatcherA.id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("remove_staff", () => {
  const remove = (tx: Transaction, id: string) => tx.query("select public.remove_staff($1)", [id]);

  it("an admin removes a dispatcher: soft delete, audited, and it applies at once", async () => {
    const result = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("adminA"));
      await remove(tx, people.dispatcherA.id);
      // Again: nothing changes, no error (idempotent by design).
      await remove(tx, people.dispatcherA.id);
      // The removed dispatcher's access token is still valid, but reads nothing.
      await become(tx, claimsFor("dispatcherA"));
      const helpers = await one<{ tenant: string | null; role: string | null }>(
        tx,
        "select app.tenant_id() as tenant, app.staff_role() as role",
      );
      const seen = {
        customers: (await rows(tx, "select id from customer")).length,
        properties: (await rows(tx, "select id from property")).length,
        workOrders: (await rows(tx, "select id from work_order")).length,
        profiles: (await rows(tx, "select id from profiles")).length,
      };
      await tx.exec("reset role");
      const profile = await one<{ removed: boolean }>(
        tx,
        "select deleted_at is not null as removed from profiles where id = $1",
        [people.dispatcherA.id],
      );
      const audit = await rows(
        tx,
        "select actor_id, new_values ? 'deleted_at' as removal from audit_log where object_id = $1 and action = 'update'",
        [people.dispatcherA.id],
      );
      return { helpers, seen, profile, audit };
    });
    expect(result.helpers).toEqual({ tenant: null, role: null });
    expect(result.seen).toEqual({ customers: 0, properties: 0, workOrders: 0, profiles: 0 });
    expect(result.profile.removed).toBe(true);
    expect(result.audit).toEqual([{ actor_id: people.adminA.id, removal: true }]);
  });

  it("an owner who is removed (profile deleted) loses access at once too", async () => {
    const seen = await asOwner(pg, async (tx) => {
      await tx.query("update profiles set deleted_at = now() where id = $1", [people.owner1.id]);
      await become(tx, claimsFor("owner1"));
      return (await rows(tx, "select id from property")).length;
    });
    expect(seen).toBe(0);
  });

  it("a technician without open work orders can be removed; one with open orders cannot", async () => {
    await asUser(pg, claimsFor("adminA"), (tx) => remove(tx, technicians.technician2.id));
    const error = await asUser(pg, claimsFor("adminA"), (tx) =>
      remove(tx, people.technicianA.id),
    ).catch((e: unknown) => e as { code?: string; message: string; detail?: string });
    expect(error).toMatchObject({ code: "55000", message: "The technician has open work orders" });
    expect(JSON.parse((error as { detail: string }).detail)).toEqual({ openOrders: 1 });
  });

  it("not by dispatchers, not yourself, not another tenant's staff, not owners", async () => {
    await expect(
      asUser(pg, claimsFor("dispatcherA"), (tx) => remove(tx, technicians.technician2.id)),
    ).rejects.toThrow(/Only an admin can manage staff/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => remove(tx, people.adminA.id)),
    ).rejects.toThrow(/You cannot remove yourself/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => remove(tx, people.adminB.id)),
    ).rejects.toThrow(/Staff member not found/);
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) => remove(tx, people.owner1.id)),
    ).rejects.toThrow(/Staff member not found/);
  });

  it("deleted_at cannot be set directly by an admin", async () => {
    await expect(
      asUser(pg, claimsFor("adminA"), (tx) =>
        tx.query("update profiles set deleted_at = now() where id = $1", [people.dispatcherA.id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

/** What an account has done so far: opened the invite link, set a password, added a factor. */
type Access = {
  lastSignInAt?: string | null;
  password?: boolean;
  factor?: { type: "totp" | "webauthn" | "phone"; status: "verified" | "unverified" } | null;
  bannedUntil?: string | null;
  invitedAt?: string | null;
};
const now = () => new Date().toISOString();
const verifiedTotp = { type: "totp", status: "verified" } as const;
/** Signed in, password set, verified TOTP factor: what "active" means since 2026-12-08. */
const ready: Access = { lastSignInAt: now(), password: true, factor: verifiedTotp };

/**
 * A staff member of tenant A whose account came from the invite flow, as on Supabase: createUser
 * without a password stores a random hash the person never learns, then create_staff_profile
 * attaches the profile (as adminA). Then the account's later state: invited, link opened (signed
 * in), password chosen (the hash changes), factor, ban. As the migration owner.
 */
async function staffWith(tx: Transaction, role: string, access: Access) {
  const id = crypto.randomUUID();
  const email = `${role}-${id.slice(0, 8)}@example.test`;
  await tx.query("insert into auth.users (id, email, encrypted_password) values ($1, $2, $3)", [
    id,
    email,
    `$2a$10$random-initial-${id}`,
  ]);
  await become(tx, claimsFor("adminA"));
  await tx.query("select public.create_staff_profile($1, 'Osoba', $2, $3)", [id, email, role]);
  await tx.exec("reset role");
  await tx.query(
    `update auth.users set invited_at = $2, last_sign_in_at = $3, banned_until = $4,
       encrypted_password = case when $5 then '$2a$10$chosen-' || id::text else encrypted_password end
     where id = $1`,
    [
      id,
      access.invitedAt === undefined ? now() : access.invitedAt,
      access.lastSignInAt ?? null,
      access.bannedUntil ?? null,
      access.password === true,
    ],
  );
  if (access.factor) {
    await tx.query(
      "insert into auth.mfa_factors (user_id, factor_type, status) values ($1, $2, $3)",
      [id, access.factor.type, access.factor.status],
    );
  }
  return id;
}

describe("last admin: only admins with a password and a verified TOTP factor, not banned or removed, count", () => {
  const demoteAdminA = (tx: Transaction) =>
    tx.query("update profiles set role = 'dispatcher' where id = $1", [people.adminA.id]);
  const lastAdmin = /The last active admin of a tenant cannot be demoted or removed/;
  const refusedWithSecond = (access: Access) =>
    expect(
      asOwner(pg, async (tx) => {
        await staffWith(tx, "admin", access);
        await demoteAdminA(tx);
      }),
    ).rejects.toThrow(lastAdmin);

  it("an admin who never signed in does not count", async () => {
    await refusedWithSecond({ lastSignInAt: null });
  });

  it("an admin who opened the invite link but has no password and no factor does not count", async () => {
    await refusedWithSecond({ lastSignInAt: now() });
  });

  it("an admin with a password but no factor does not count", async () => {
    await refusedWithSecond({ lastSignInAt: now(), password: true });
  });

  it("an unverified TOTP factor does not count", async () => {
    await refusedWithSecond({
      lastSignInAt: now(),
      password: true,
      factor: { type: "totp", status: "unverified" },
    });
  });

  it("a verified factor of another type (phone) does not count", async () => {
    await refusedWithSecond({
      lastSignInAt: now(),
      password: true,
      factor: { type: "phone", status: "verified" },
    });
  });

  it("a verified TOTP factor without a password does not count", async () => {
    await refusedWithSecond({ lastSignInAt: now(), factor: verifiedTotp });
  });

  it("a banned admin does not count, even with a verified factor", async () => {
    await refusedWithSecond({
      ...ready,
      bannedUntil: new Date(Date.now() + 86_400_000).toISOString(),
    });
  });

  it("a removed admin does not count, even with a verified factor", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const other = await staffWith(tx, "admin", ready);
        await tx.query("update profiles set deleted_at = now() where id = $1", [other]);
        await demoteAdminA(tx);
      }),
    ).rejects.toThrow(lastAdmin);
  });

  it("an admin with a password and a verified TOTP factor counts (also after a ban expired)", async () => {
    await asOwner(pg, async (tx) => {
      await staffWith(tx, "admin", ready);
      await demoteAdminA(tx);
    });
    await asOwner(pg, async (tx) => {
      await staffWith(tx, "admin", {
        ...ready,
        bannedUntil: new Date(Date.now() - 86_400_000).toISOString(),
      });
      await demoteAdminA(tx);
    });
  });

  it("through remove_staff too: the other admin removing the last counted one is refused", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        // A ready second admin removes adminA, while a third admin only opened the invite link.
        const other = await staffWith(tx, "admin", ready);
        await staffWith(tx, "admin", { lastSignInAt: now() });
        await become(tx, { sub: other, tenant_id: tenantA, staff_role: "admin", aal: "aal2" });
        await tx.query("select public.remove_staff($1)", [people.adminA.id]);
        // Now only `other` counts; removing it (by the service role) must fail.
        await becomeService(tx);
        await tx.query("update profiles set deleted_at = now() where id = $1", [other]);
      }),
    ).rejects.toThrow(lastAdmin);
  });
});

describe("status on the Korisnici page: 'active' only with a password and a verified TOTP factor", () => {
  const statusOf = (role: string, access: Access, switchedOff = false) =>
    asOwner(pg, async (tx) => {
      if (switchedOff) {
        await tx.exec(
          "create or replace function app.technician_access_enabled() returns boolean language sql stable as 'select false'",
        );
      }
      const id = await staffWith(tx, role, access);
      await become(tx, claimsFor("adminA"));
      return (
        await one<{ status: string }>(tx, "select status from public.staff_list() where id = $1", [
          id,
        ])
      ).status;
    });

  it("invited, link not opened: invited", async () => {
    expect(await statusOf("dispatcher", {})).toBe("invited");
  });

  it("opened the link, no password, no factor: invited", async () => {
    expect(await statusOf("admin", { lastSignInAt: now() })).toBe("invited");
  });

  it("password set, no factor: invited", async () => {
    expect(await statusOf("dispatcher", { lastSignInAt: now(), password: true })).toBe("invited");
  });

  it("password and an unverified TOTP factor: invited", async () => {
    expect(
      await statusOf("admin", {
        lastSignInAt: now(),
        password: true,
        factor: { type: "totp", status: "unverified" },
      }),
    ).toBe("invited");
  });

  it("password and a verified TOTP factor: active", async () => {
    expect(await statusOf("admin", ready)).toBe("active");
    expect(await statusOf("dispatcher", ready)).toBe("active");
  });

  it("signed in with a password but never invited (the dev seed dispatcher), no factor yet: invited", async () => {
    expect(
      await statusOf("dispatcher", { invitedAt: null, lastSignInAt: now(), password: true }),
    ).toBe("invited");
  });

  it("never invited and never signed in (the invite was not sent): no access", async () => {
    expect(await statusOf("dispatcher", { invitedAt: null })).toBe("no_access");
  });

  it("technicians follow the same rules now that technician access is on (migration 0027)", async () => {
    expect(await statusOf("technician", { invitedAt: null })).toBe("no_access");
    expect(await statusOf("technician", {})).toBe("invited");
    expect(await statusOf("technician", { lastSignInAt: now(), password: true })).toBe("invited");
    expect(await statusOf("technician", ready)).toBe("active");
  });

  it("with the switch off, technicians would show no access again", async () => {
    expect(await statusOf("technician", ready, true)).toBe("no_access");
  });
});

// Password link (migration 0022): for staff who opened the invite link but never set a password.
// Supabase refuses a new invite to such an account; a recovery link leads to /login/set-password.
describe("password link: staff who signed in without a password", () => {
  const linkOpened: Access = { lastSignInAt: now() };
  const targets = (person: Person, aal?: "aal1" | "aal2") =>
    asUser(pg, claimsFor(person, aal), async (tx) =>
      (await rows<{ id: string }>(tx, "select id from public.staff_needing_password()")).map(
        (row) => row.id,
      ),
    );

  it("staff_needing_password lists only them, only to the tenant's admins", async () => {
    const result = await asOwner(pg, async (tx) => {
      const needs = await staffWith(tx, "dispatcher", linkOpened);
      const needsAdmin = await staffWith(tx, "admin", linkOpened);
      const withPassword = await staffWith(tx, "dispatcher", {
        lastSignInAt: now(),
        password: true,
      });
      const neverSignedIn = await staffWith(tx, "dispatcher", {});
      const technician = await staffWith(tx, "technician", linkOpened);
      const removed = await staffWith(tx, "dispatcher", linkOpened);
      await tx.query("update profiles set deleted_at = now() where id = $1", [removed]);
      const banned = await staffWith(tx, "dispatcher", {
        ...linkOpened,
        bannedUntil: new Date(Date.now() + 86_400_000).toISOString(),
      });
      const ids = async (person: Person, aal?: "aal1" | "aal2") => {
        await become(tx, claimsFor(person, aal));
        const list = (
          await rows<{ id: string }>(tx, "select id from public.staff_needing_password()")
        ).map((row) => row.id);
        await tx.exec("reset role");
        return list;
      };
      return {
        expected: [needs, needsAdmin, technician],
        excluded: [withPassword, neverSignedIn, removed, banned],
        admin: await ids("adminA"),
        adminAal1: await ids("adminA", "aal1"),
        dispatcher: await ids("dispatcherA"),
        otherTenant: await ids("adminB"),
      };
    });
    expect(result.admin.sort()).toEqual(result.expected.sort());
    for (const id of result.excluded) expect(result.admin).not.toContain(id);
    expect(result.adminAal1).toEqual([]);
    expect(result.dispatcher).toEqual([]);
    expect(result.otherTenant).toEqual([]);
    expect(await targets("owner1")).toEqual([]);
  });

  it("request_password_link returns the account's email and is audited with the admin as actor", async () => {
    const result = await asOwner(pg, async (tx) => {
      const id = await staffWith(tx, "dispatcher", linkOpened);
      await become(tx, claimsFor("adminA"));
      const { email } = await one<{ email: string }>(
        tx,
        "select public.request_password_link($1) as email",
        [id],
      );
      await tx.exec("reset role");
      const audit = await rows<{ actor_id: string; new_values: Record<string, unknown> }>(
        tx,
        "select actor_id, new_values from audit_log where object_id = $1 and new_values ? 'password_link_requested'",
        [id],
      );
      const account = await one<{ email: string }>(
        tx,
        "select email from auth.users where id = $1",
        [id],
      );
      return { email, account: account.email, audit };
    });
    expect(result.email).toBe(result.account);
    expect(result.audit).toEqual([
      { actor_id: people.adminA.id, new_values: { password_link_requested: true } },
    ]);
  });

  it("technicians get one too, now that technician access is on", async () => {
    const email = await asOwner(pg, async (tx) => {
      const id = await staffWith(tx, "technician", linkOpened);
      await become(tx, claimsFor("adminA"));
      return (
        await one<{ email: string | null }>(
          tx,
          "select public.request_password_link($1) as email",
          [id],
        )
      ).email;
    });
    expect(email).toMatch(/@/);
  });

  it("refused for anyone who does not need it, for dispatchers, for oneself and across tenants", async () => {
    const attempt = (access: Access | null, role = "dispatcher", person: Person = "adminA") =>
      asOwner(pg, async (tx) => {
        const id = access ? await staffWith(tx, role, access) : people.adminA.id;
        await become(tx, claimsFor(person));
        await tx.query("select public.request_password_link($1)", [id]);
      });
    const notNeeded = /does not need a password link/;
    await expect(attempt({ lastSignInAt: now(), password: true })).rejects.toThrow(notNeeded);
    await expect(attempt({})).rejects.toThrow(notNeeded);
    await expect(attempt(ready)).rejects.toThrow(notNeeded);
    await expect(attempt(linkOpened, "dispatcher", "dispatcherA")).rejects.toThrow(
      /Only an admin can manage staff/,
    );
    await expect(attempt(linkOpened, "dispatcher", "adminB")).rejects.toThrow(
      /Staff member not found/,
    );
    await expect(attempt(null)).rejects.toThrow(/You cannot send yourself a password link/);
    await expect(
      asOwner(pg, async (tx) => {
        const id = await staffWith(tx, "dispatcher", linkOpened);
        await tx.query("update profiles set deleted_at = now() where id = $1", [id]);
        await become(tx, claimsFor("adminA"));
        await tx.query("select public.request_password_link($1)", [id]);
      }),
    ).rejects.toThrow(/Staff member not found/);
  });
});

// Two-factor reset (decided 2026-12-07; tightened 2026-12-08): checked with the admin's own token
// before any factor is deleted. Never one's own; only an active admin (password and verified TOTP)
// may reset someone else, so the admin doing it always remains a working admin.
describe("two-factor reset: authorize_mfa_reset before any factor is deleted", () => {
  const authorize = (claims: Claims, target: string) =>
    asOwner(pg, async (tx) => {
      await become(tx, claims);
      return (
        await one<{ name: string }>(tx, "select public.authorize_mfa_reset($1) as name", [target])
      ).name;
    });

  it("an active admin may reset another admin or a dispatcher of the tenant", async () => {
    expect(await authorize(claimsFor("adminA"), people.dispatcherA.id)).toBe("dispatcherA");
    const result = await asOwner(pg, async (tx) => {
      const other = await staffWith(tx, "admin", ready);
      await become(tx, claimsFor("adminA"));
      return (
        await one<{ name: string }>(tx, "select public.authorize_mfa_reset($1) as name", [other])
      ).name;
    });
    expect(result).toBe("Osoba");
  });

  it("never one's own two-factor login", async () => {
    await expect(authorize(claimsFor("adminA"), people.adminA.id)).rejects.toThrow(
      /cannot reset their own two-factor login/,
    );
  });

  it("an admin at aal2 without a password (not active) may not reset anyone", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const notReady = await staffWith(tx, "admin", {
          lastSignInAt: now(),
          factor: verifiedTotp,
        });
        await become(tx, { sub: notReady, tenant_id: tenantA, staff_role: "admin", aal: "aal2" });
        await tx.query("select public.authorize_mfa_reset($1)", [people.adminA.id]);
      }),
    ).rejects.toThrow(/Only an active admin can reset two-factor login/);
  });

  it("not dispatchers, not without two-factor login, not across tenants", async () => {
    await expect(authorize(claimsFor("dispatcherA"), people.technicianA.id)).rejects.toThrow(
      /Only an admin/,
    );
    await expect(authorize(claimsFor("adminA", "aal1"), people.dispatcherA.id)).rejects.toThrow(
      /Only an admin/,
    );
    await expect(authorize(claimsFor("adminA"), people.adminB.id)).rejects.toThrow(
      /Staff member not found/,
    );
  });

  it("log_mfa_reset (after the deletion) refuses an actor who is not an active admin", async () => {
    await expect(
      asOwner(pg, async (tx) => {
        const notReady = await staffWith(tx, "admin", {
          lastSignInAt: now(),
          factor: verifiedTotp,
        });
        await becomeService(tx);
        await tx.query(
          "select public.log_mfa_reset($1, $2, array['00000000-0000-4000-8000-000000000901']::uuid[])",
          [people.dispatcherA.id, notReady],
        );
      }),
    ).rejects.toThrow(/Only an active admin can reset two-factor login/);
  });

  it("authorize_mfa_reset is for logged-in users only, never anonymous visitors", async () => {
    const can = await asOwner(pg, (tx) =>
      rows<{ role: string; ok: boolean }>(
        tx,
        "select r as role, has_function_privilege(r, 'public.authorize_mfa_reset(uuid)', 'execute') as ok from unnest(array['anon', 'authenticated']) r order by 1",
      ),
    );
    expect(can).toEqual([
      { role: "anon", ok: false },
      { role: "authenticated", ok: true },
    ]);
  });
});

// Supabase stores a random hash for an account created without a password, so a password counts as
// set only once the hash differs from the one recorded when the invite flow attached the profile
// (migration 0023).
describe("password set: the account's hash changed since the invite flow created it", () => {
  const statusOf = (access: Access) =>
    asOwner(pg, async (tx) => {
      const id = await staffWith(tx, "admin", access);
      await become(tx, claimsFor("adminA"));
      return (
        await one<{ status: string }>(tx, "select status from public.staff_list() where id = $1", [
          id,
        ])
      ).status;
    });

  it("the random initial hash with a verified TOTP factor is not a password: still invited", async () => {
    expect(await statusOf({ lastSignInAt: now(), factor: verifiedTotp })).toBe("invited");
  });

  it("a chosen password (new hash) with a verified TOTP factor: active", async () => {
    expect(await statusOf({ lastSignInAt: now(), password: true, factor: verifiedTotp })).toBe(
      "active",
    );
  });

  it("the initial hash is kept where users and the API cannot read it", async () => {
    const can = await asOwner(pg, (tx) =>
      rows<{ role: string; ok: boolean }>(
        tx,
        "select r as role, has_table_privilege(r, 'app.staff_initial_password', 'select') as ok from unnest(array['anon', 'authenticated', 'service_role']) r order by 1",
      ),
    );
    expect(can.every((row) => !row.ok)).toBe(true);
  });

  it("an account without any hash (created outside the invite flow) has no password", async () => {
    const status = await asOwner(pg, async (tx) => {
      const id = crypto.randomUUID();
      await tx.query(
        "insert into auth.users (id, email, last_sign_in_at, encrypted_password) values ($1, $2, now(), null)",
        [id, `nohash-${id.slice(0, 8)}@example.test`],
      );
      await tx.query(
        "insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'verified')",
        [id],
      );
      await tx.query(
        "insert into profiles (id, tenant_id, full_name, email, role) values ($1, $2, 'Bez lozinke', $3, 'admin')",
        [id, tenantA, `nohash-${id.slice(0, 8)}@example.test`],
      );
      await become(tx, claimsFor("adminA"));
      return (
        await one<{ status: string }>(tx, "select status from public.staff_list() where id = $1", [
          id,
        ])
      ).status;
    });
    expect(status).toBe("invited");
  });

  it("accounts not created by the invite flow (seeded with a real password) count as having one", async () => {
    // fixtures: adminA was created with a password, no recorded initial hash.
    expect((await staffList("adminA")).find((row) => row.id === people.adminA.id)?.status).toBe(
      "active",
    );
  });
});
