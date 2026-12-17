import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  people,
  seed,
  seedCatalog,
  seedProperties,
  seedWorkOrders,
  workOrders,
} from "./fixtures";
import { asOwner, asService, asUser, become, becomeService, createTestDb, rows } from "./harness";

// Technician profile (migration 0034, decided 2026-12-17): users change their own name, phone,
// app language and notification setting only through public.update_my_profile; role, tenant,
// e-mail, removal and assignments stay with the office, enforced by the database. Password
// change attempts are kept and audited by service-role functions.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
  await seedWorkOrders(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const technician = people.technicianA.id;

async function attempt(tx: Transaction, sql: string, params: unknown[] = []): Promise<string> {
  await tx.exec("savepoint attempt");
  try {
    await tx.query(sql, params);
    await tx.exec("release savepoint attempt");
    return "ok";
  } catch (error) {
    await tx.exec("rollback to savepoint attempt");
    return (error as Error).message;
  }
}

const update = (tx: Transaction, changes: unknown) =>
  tx.query<{ profile: Record<string, unknown> }>(
    "select public.update_my_profile($1::jsonb) as profile",
    [JSON.stringify(changes)],
  );

type Profile = {
  full_name: string;
  phone: string | null;
  app_language: string | null;
  push_enabled: boolean;
  role: string | null;
  tenant_id: string;
  email: string;
  deleted_at: string | null;
};

async function profileOf(tx: Transaction, id: string): Promise<Profile> {
  await tx.exec("reset role");
  const [row] = await rows<Profile>(
    tx,
    "select full_name, phone, app_language::text, push_enabled, role::text, tenant_id, email, deleted_at from profiles where id = $1",
    [id],
  );
  return row!;
}

describe("update_my_profile: the user's own name, phone, language and notifications", () => {
  it("changes only the keys given and returns the result", async () => {
    const result = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      const first = (await update(tx, { full_name: "  Novo Ime  ", phone: "+387 65 123 456" }))
        .rows[0]!.profile;
      const second = (await update(tx, { app_language: "de", push_enabled: false })).rows[0]!
        .profile;
      return { first, second, stored: await profileOf(tx, technician) };
    });
    expect(result.first).toEqual({
      full_name: "Novo Ime",
      phone: "+387 65 123 456",
      app_language: null,
      push_enabled: true,
    });
    expect(result.second).toEqual({
      full_name: "Novo Ime",
      phone: "+387 65 123 456",
      app_language: "de",
      push_enabled: false,
    });
    expect(result.stored).toMatchObject({
      full_name: "Novo Ime",
      phone: "+387 65 123 456",
      app_language: "de",
      push_enabled: false,
      role: "technician",
    });
  });

  it("clears the phone and the language with null", async () => {
    const result = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      await update(tx, { phone: "065 123 456", app_language: "en" });
      await update(tx, { phone: null, app_language: null });
      const cleared = await profileOf(tx, technician);
      await update(tx, { phone: "065 123 456" });
      await update(tx, { phone: "   " });
      const blank = await profileOf(tx, technician);
      return { cleared, blank };
    });
    expect(result.cleared).toMatchObject({ phone: null, app_language: null });
    expect(result.blank).toMatchObject({ phone: null });
  });

  it("audits name and phone changes as the user, not the language or notifications", async () => {
    const audit = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      await update(tx, { full_name: "Ime Prezime", phone: "065 111 222" });
      await update(tx, { app_language: "de", push_enabled: false });
      await update(tx, { full_name: "Ime Prezime" });
      await tx.exec("reset role");
      return rows<{ actor_id: string; old_values: unknown; new_values: unknown }>(
        tx,
        "select actor_id, old_values, new_values from audit_log where object_type = 'profiles' and object_id = $1 and action = 'update' order by created_at",
        [technician],
      );
    });
    expect(audit).toEqual([
      {
        actor_id: technician,
        old_values: { full_name: "technicianA", phone: null },
        new_values: { full_name: "Ime Prezime", phone: "065 111 222" },
      },
    ]);
  });

  it("refuses invalid values and every other field", async () => {
    const result = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      const out: Record<string, string> = {};
      const cases: Record<string, unknown> = {
        emptyName: { full_name: "   " },
        longName: { full_name: "x".repeat(101) },
        nameNotText: { full_name: 7 },
        badPhone: { phone: "call me" },
        shortPhone: { phone: "12345" },
        phoneNotText: { phone: 65123456 },
        badLanguage: { app_language: "fr" },
        pushNotBoolean: { push_enabled: "false" },
        role: { role: "admin" },
        tenant: { tenant_id: people.adminB.tenant },
        email: { email: "x@example.com" },
        deleted: { deleted_at: "2026-01-01" },
        empty: {},
        notObject: ["full_name"],
      };
      for (const [name, changes] of Object.entries(cases)) {
        out[name] = await attempt(tx, "select public.update_my_profile($1::jsonb)", [
          JSON.stringify(changes),
        ]);
      }
      return { out, stored: await profileOf(tx, technician) };
    });
    expect(result.out).toEqual({
      emptyName: "The name is not valid",
      longName: "The name is not valid",
      nameNotText: "The name is not valid",
      badPhone: "The phone number is not valid",
      shortPhone: "The phone number is not valid",
      phoneNotText: "The phone number is not valid",
      badLanguage: "The language is not valid",
      pushNotBoolean: "The notification setting is not valid",
      role: "This field cannot be changed: role",
      tenant: "This field cannot be changed: tenant_id",
      email: "This field cannot be changed: email",
      deleted: "This field cannot be changed: deleted_at",
      empty: "Nothing to change",
      notObject: "Nothing to change",
    });
    expect(result.stored).toMatchObject({
      full_name: "technicianA",
      role: "technician",
      tenant_id: people.technicianA.tenant,
      deleted_at: null,
    });
  });

  it("staff need two-factor login; an owner may rename themselves", async () => {
    const aal1 = await asUser(pg, claimsFor("technicianA", "aal1"), (tx) =>
      attempt(tx, 'select public.update_my_profile(\'{"full_name":"X"}\')'),
    );
    const owner = await asUser(pg, claimsFor("owner1"), (tx) =>
      attempt(tx, 'select public.update_my_profile(\'{"full_name":"X"}\')'),
    );
    const service = await asService(pg, (tx) =>
      attempt(tx, 'select public.update_my_profile(\'{"full_name":"X"}\')'),
    );
    expect({ aal1, owner, service }).toEqual({
      aal1: "Not allowed",
      owner: "ok",
      service: "permission denied for function update_my_profile",
    });
  });

  it("a removed user cannot change their profile", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query("update profiles set deleted_at = now() where id = $1", [technician]);
      await become(tx, claimsFor("technicianA"));
      return attempt(tx, 'select public.update_my_profile(\'{"full_name":"X"}\')');
    });
    expect(result).toBe("Not allowed");
  });
});

describe("role, tenant, e-mail, removal and assignments stay with the office", () => {
  it("no user writes profile columns directly, not even their own", async () => {
    const columns: Record<string, string> = {
      full_name: "'X'",
      phone: "'065 123 456'",
      language: "'de'",
      app_language: "'de'",
      push_enabled: "false",
      role: "'admin'",
      tenant_id: `'${people.adminB.tenant}'`,
      email: "'x@example.com'",
      deleted_at: "now()",
    };
    const result = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      const out: Record<string, string> = {};
      for (const [column, value] of Object.entries(columns)) {
        out[column] = await attempt(tx, `update profiles set ${column} = ${value} where id = $1`, [
          technician,
        ]);
      }
      return { out, stored: await profileOf(tx, technician) };
    });
    for (const message of Object.values(result.out)) {
      expect(message).toBe("permission denied for table profiles");
    }
    expect(result.stored).toMatchObject({
      full_name: "technicianA",
      role: "technician",
      tenant_id: people.technicianA.tenant,
      push_enabled: true,
      deleted_at: null,
    });
  });

  it("update_my_profile never touches another profile", async () => {
    const admin = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      await update(tx, { full_name: "Samo ja" });
      return profileOf(tx, people.adminA.id);
    });
    expect(admin.full_name).toBe("adminA");
  });

  it("a technician cannot change who an order is assigned to, or its status", async () => {
    // The row is not the technician's to write: an error, or no row changed (RLS).
    const changed = async (tx: Transaction, sql: string) => {
      await tx.exec("savepoint attempt");
      try {
        const result = await tx.query(sql, [workOrders.wo1.id]);
        await tx.exec("release savepoint attempt");
        return result.affectedRows ?? 0;
      } catch {
        await tx.exec("rollback to savepoint attempt");
        return 0;
      }
    };
    const result = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      const out = {
        technician: await changed(tx, "update work_order set technician_id = null where id = $1"),
        status: await changed(tx, "update work_order set status = 'cancelled' where id = $1"),
      };
      await tx.exec("reset role");
      const [order] = await rows<{ technician_id: string; status: string }>(
        tx,
        "select technician_id, status::text from work_order where id = $1",
        [workOrders.wo1.id],
      );
      return { out, order };
    });
    expect(result).toEqual({
      out: { technician: 0, status: 0 },
      order: { technician_id: technician, status: "scheduled" },
    });
  });
});

describe("password change attempts (the API's service role)", () => {
  const allowed = async (tx: Transaction) =>
    (
      await rows<{ ok: boolean }>(tx, "select public.password_change_allowed($1) as ok", [
        technician,
      ])
    )[0]!.ok;
  const record = (tx: Transaction, succeeded: boolean) =>
    tx.query("select public.record_password_change($1, $2)", [technician, succeeded]);

  it("allows 5 failed attempts in 15 minutes, then refuses", async () => {
    const result = await asService(pg, async (tx) => {
      const steps: boolean[] = [await allowed(tx)];
      for (let i = 0; i < 5; i++) {
        await record(tx, false);
        steps.push(await allowed(tx));
      }
      return steps;
    });
    expect(result).toEqual([true, true, true, true, true, false]);
  });

  it("successful changes and other users' failures do not count", async () => {
    const result = await asService(pg, async (tx) => {
      for (let i = 0; i < 4; i++) await record(tx, false);
      for (let i = 0; i < 3; i++) await record(tx, true);
      for (let i = 0; i < 5; i++)
        await tx.query("select public.record_password_change($1, false)", [people.dispatcherA.id]);
      return allowed(tx);
    });
    expect(result).toBe(true);
  });

  it("older failures do not count, and are deleted after a day", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query(
        "insert into password_change_attempt (tenant_id, user_id, succeeded, created_at) select $1, $2, false, now() - interval '20 minutes' from generate_series(1, 5)",
        [people.technicianA.tenant, technician],
      );
      await tx.query(
        "insert into password_change_attempt (tenant_id, user_id, succeeded, created_at) values ($1, $2, false, now() - interval '2 days')",
        [people.technicianA.tenant, technician],
      );
      await becomeService(tx);
      const ok = await allowed(tx);
      await record(tx, false);
      await tx.exec("reset role");
      const [{ n }] = (await rows<{ n: number }>(
        tx,
        "select count(*)::int as n from password_change_attempt where user_id = $1",
        [technician],
      )) as [{ n: number }];
      return { ok, n };
    });
    expect(result).toEqual({ ok: true, n: 6 });
  });

  it("a change is audited as the user; a failure is not", async () => {
    const audit = await asService(pg, async (tx) => {
      await record(tx, false);
      await record(tx, true);
      await tx.exec("reset role");
      return rows<{ actor_id: string; new_values: unknown }>(
        tx,
        "select actor_id, new_values from audit_log where object_type = 'profiles' and object_id = $1 and action = 'update'",
        [technician],
      );
    });
    expect(audit).toEqual([{ actor_id: technician, new_values: { password_changed: true } }]);
  });

  it("only the service role keeps attempts; a removed user is refused", async () => {
    const user = await asUser(pg, claimsFor("technicianA"), async (tx) => ({
      allowed: await attempt(tx, "select public.password_change_allowed($1)", [technician]),
      record: await attempt(tx, "select public.record_password_change($1, true)", [technician]),
      table: await attempt(tx, "select * from password_change_attempt"),
    }));
    expect(user).toEqual({
      allowed: "permission denied for function password_change_allowed",
      record: "permission denied for function record_password_change",
      table: "permission denied for table password_change_attempt",
    });
    const removed = await asOwner(pg, async (tx) => {
      await tx.query("update profiles set deleted_at = now() where id = $1", [technician]);
      await becomeService(tx);
      return attempt(tx, "select public.record_password_change($1, true)", [technician]);
    });
    expect(removed).toBe("Not allowed");
  });
});
