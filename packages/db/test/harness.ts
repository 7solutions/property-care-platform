import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const here = import.meta.dirname;

/**
 * The migrations the tests apply: packages/db/migrations, or a copy outside it named by
 * PCP_TEST_MIGRATIONS_DIR. Only the mutation runner (scripts/mutate.ts) sets it, so a mutated
 * migration only ever exists in a temporary copy, never in the real file.
 */
export function migrationsFolder(): string {
  return process.env.PCP_TEST_MIGRATIONS_DIR ?? resolve(here, "../migrations");
}

/**
 * Default privileges Supabase gives anon, authenticated and service_role on new public tables.
 * Older projects grant everything ("permissive"); newer ones grant only TRUNCATE, REFERENCES
 * and TRIGGER on tables and nothing on functions ("restrictive"). Migrations must be correct
 * under both: permissive catches a missing REVOKE, restrictive a missing GRANT.
 */
export const supabaseDefaults = {
  permissive: `
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `,
  restrictive: `
    alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated, service_role;
  `,
} as const;
export type SupabaseDefaults = keyof typeof supabaseDefaults;

/** A fresh in-memory Postgres with the Supabase stand-ins and all migrations applied. */
export async function createTestDb(defaults: SupabaseDefaults = "permissive"): Promise<PGlite> {
  const pg = new PGlite();
  await pg.exec(readFileSync(resolve(here, "supabase-stub.sql"), "utf8"));
  await pg.exec(supabaseDefaults[defaults]);
  await migrate(drizzle(pg), { migrationsFolder: migrationsFolder() });
  return pg;
}

/**
 * A test database migrated only up to and including the migration with this tag, to put data
 * in place that a later migration must carry over. migrateRest() then applies the rest.
 */
export async function createTestDbUntil(
  tag: string,
  defaults: SupabaseDefaults = "permissive",
): Promise<{ pg: PGlite; migrateRest: () => Promise<void> }> {
  const source = migrationsFolder();
  const journal = JSON.parse(readFileSync(resolve(source, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  const last = journal.entries.findIndex((entry) => entry.tag === tag);
  if (last < 0) throw new Error(`No migration ${tag}`);
  const partial = mkdtempSync(resolve(tmpdir(), "pcp-migrations-"));
  mkdirSync(resolve(partial, "meta"));
  for (const entry of journal.entries.slice(0, last + 1)) {
    copyFileSync(resolve(source, `${entry.tag}.sql`), resolve(partial, `${entry.tag}.sql`));
  }
  writeFileSync(
    resolve(partial, "meta/_journal.json"),
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, last + 1) }),
  );
  const pg = new PGlite();
  await pg.exec(readFileSync(resolve(here, "supabase-stub.sql"), "utf8"));
  await pg.exec(supabaseDefaults[defaults]);
  await migrate(drizzle(pg), { migrationsFolder: partial });
  return {
    pg,
    migrateRest: async () => {
      await migrate(drizzle(pg), { migrationsFolder: source });
      rmSync(partial, { recursive: true, force: true });
    },
  };
}

/** Assurance level: aal2 after two-factor verification (Supabase MFA). */
export type Aal = "aal1" | "aal2";

export type Claims = { sub: string; tenant_id?: string; staff_role?: string; aal?: Aal };

/** Run fn inside a transaction that is always rolled back, so tests never affect each other. */
async function inRollback<T>(pg: PGlite, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await pg.transaction(async (tx) => {
    result = await fn(tx);
    await tx.rollback();
  });
  return result as T;
}

/**
 * Run fn as a logged-in user: role authenticated with the given JWT claims (like PostgREST).
 * Inside fn, "reset role" switches back to the migration owner to inspect results.
 */
export function asUser<T>(pg: PGlite, claims: Claims, fn: (tx: Transaction) => Promise<T>) {
  return inRollback(pg, async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: "authenticated", ...claims }),
    ]);
    await tx.exec("set local role authenticated");
    return fn(tx);
  });
}

/** Run fn as the Supabase service role (bypasses RLS, but not triggers). */
export function asService<T>(pg: PGlite, fn: (tx: Transaction) => Promise<T>) {
  return inRollback(pg, async (tx) => {
    await tx.exec("set local role service_role");
    return fn(tx);
  });
}

/** Run fn as the migration owner (superuser in PGlite), rolled back afterwards. */
export function asOwner<T>(pg: PGlite, fn: (tx: Transaction) => Promise<T>) {
  return inRollback(pg, fn);
}

export async function rows<T>(tx: Transaction | PGlite, sql: string, params: unknown[] = []) {
  return (await tx.query<T>(sql, params)).rows;
}

/**
 * Inside an asOwner transaction: act as a logged-in user from here on ("reset role" goes back
 * to the migration owner). Lets a test prepare data as the owner, then check a user's view.
 */
export async function become(tx: Transaction, claims: Claims) {
  await tx.exec("reset role");
  await tx.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ role: "authenticated", ...claims }),
  ]);
  await tx.exec("set local role authenticated");
}

/** Inside an asOwner transaction: act as the service role from here on. */
export async function becomeService(tx: Transaction) {
  await tx.exec("reset role");
  await tx.query("select set_config('request.jwt.claims', '', true)");
  await tx.exec("set local role service_role");
}
