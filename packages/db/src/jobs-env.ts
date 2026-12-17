import { existsSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";

// Shared by the scheduled jobs' development scripts (jobs-setup.ts, jobs-run.ts): they run only
// against a development database, checked twice (decided 2026-12-17): APP_ENV=development in
// .env.local, and the database's own marker (app.deployment, migration 0033). A .env.local that
// points at production by mistake is stopped by the second check.

const envFile = resolve(process.cwd(), "../../.env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see .env.example).`);
  return value;
}

export type Sql = ReturnType<typeof postgres>;

/** The repo root, where supabase/ lives (scripts run from packages/db). */
export const repoRoot = resolve(process.cwd(), "../..");

/** The project ref from NEXT_PUBLIC_SUPABASE_URL (https://<ref>.supabase.co). */
export function projectRef(): string {
  const host = new URL(required("NEXT_PUBLIC_SUPABASE_URL")).hostname;
  const ref = host.split(".")[0] ?? "";
  if (!/^[a-z0-9]{20}$/.test(ref) || !host.endsWith(".supabase.co")) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL is not a hosted Supabase project URL.");
  }
  return ref;
}

/** Refuses unless .env.local says development. Returns a connection to DATABASE_URL. */
export function connectDevelopment(what: string): Sql {
  if (process.env.APP_ENV !== "development") {
    throw new Error(`Refusing to ${what} unless APP_ENV=development.`);
  }
  return postgres(required("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
}

/** The database's own marker: 'development', 'staging', 'production' or 'unknown'. */
export async function databaseEnvironment(sql: Sql): Promise<string> {
  const [row] = await sql<{ env: string }[]>`select app.environment() as env`;
  return row?.env ?? "unknown";
}

/** Refuses unless the database itself is marked as development. */
export async function requireDevelopmentDatabase(sql: Sql, what: string) {
  const env = await databaseEnvironment(sql);
  if (env !== "development") {
    throw new Error(
      `Refusing to ${what}: the database is marked '${env}', not 'development' (run pnpm jobs:setup on the development project first).`,
    );
  }
}
