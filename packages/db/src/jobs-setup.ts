/**
 * Sets up the scheduled jobs and the push sender on the development project (decided 2026-12-17,
 * migrations 0033 and 0035):
 *
 *   pnpm dlx --allow-build=supabase supabase@3.6.0 login   (once per machine)
 *   pnpm jobs:setup
 *
 * 0. Refuses unless DATABASE_URL and NEXT_PUBLIC_SUPABASE_URL are the same Supabase project.
 * 1. Marks the database as development (app.deployment), unless it is marked already. A database
 *    marked anything else is refused, so is APP_ENV other than development.
 * 2. Checks that migrations 0033 and 0035 scheduled the jobs (pg_cron).
 * 3. Puts the Edge Functions' URLs and a new random secret into Vault (pcp_jobs_function_url,
 *    pcp_push_function_url, pcp_jobs_secret), unless they exist.
 * 4. Deploys the Edge Functions jobs-storage-cleanup and push-send (Supabase CLI, bundled by the
 *    API, no Docker).
 * 5. Gives the functions the same secret (PCP_JOBS_SECRET), read from Vault, and EXPO_ACCESS_TOKEN
 *    from .env.local when it is set, passed through a temporary file that is deleted at once. No
 *    secret is ever printed.
 *
 * With --no-deploy only steps 1 to 3 run (no Supabase CLI login needed): enough for
 * pnpm e2e:jobs --no-storage.
 *
 * Safe to run again. Production is set up by hand from docs/runbook.md, never with this script.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { databaseProjectRef, pnpmCommand } from "./jobs-cli";
import {
  connectDevelopment,
  databaseEnvironment,
  projectRef,
  repoRoot,
  required,
  type Sql,
} from "./jobs-env";

const cli = ["dlx", "--allow-build=supabase", "supabase@3.6.0"];
const functionNames = ["jobs-storage-cleanup", "push-send"] as const;
/** The pg_cron jobs of migrations 0033 (scheduled jobs) and 0035 (push). */
const cronJobs = [
  "pcp-contract-end",
  "pcp-idempotency-expiry",
  "pcp-monthly-visits",
  "pcp-push-receipts",
  "pcp-push-send",
  "pcp-quote-reminders",
  "pcp-storage-cleanup",
];

function supabase(args: string[]) {
  // No shell: the arguments reach the CLI exactly as given (pnpmCommand, jobs-cli.ts).
  const { command, prefix } = pnpmCommand(process.env, process.platform, process.execPath);
  const result = spawnSync(command, [...prefix, ...cli, ...args], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (result.error) throw new Error(`Could not start pnpm: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `supabase ${args[0]} ${args[1] ?? ""} failed. Logged in? Run: pnpm dlx --allow-build=supabase supabase@3.6.0 login`,
    );
  }
}

async function vaultSecret(sql: Sql, name: string): Promise<string | null> {
  const [row] = await sql<{ value: string }[]>`
    select decrypted_secret as value from vault.decrypted_secrets where name = ${name}`;
  return row?.value ?? null;
}

async function ensureVaultSecret(sql: Sql, name: string, value: string, description: string) {
  const [row] = await sql<{ id: string }[]>`select id from vault.secrets where name = ${name}`;
  if (row) return false;
  await sql`select vault.create_secret(${value}, ${name}, ${description})`;
  return true;
}

async function main() {
  const ref = projectRef();
  // The marker is checked on DATABASE_URL, the function goes to NEXT_PUBLIC_SUPABASE_URL's
  // project: both must be the same project. (The CLI's "production" label is only Supabase's
  // name for a project's main branch; nothing here reads it.)
  if (databaseProjectRef(required("DATABASE_URL")) !== ref) {
    throw new Error(
      "Refusing: DATABASE_URL and NEXT_PUBLIC_SUPABASE_URL are not the same Supabase project.",
    );
  }
  const sql = connectDevelopment("set up the scheduled jobs");
  try {
    const env = await databaseEnvironment(sql);
    if (env === "unknown") {
      await sql`insert into app.deployment (environment) values ('development')`;
      console.log("Database marked as development.");
    } else if (env !== "development") {
      throw new Error(`Refusing: the database is marked '${env}'.`);
    } else {
      console.log("Database already marked as development.");
    }

    const jobs = await sql<{ jobname: string; schedule: string }[]>`
      select jobname, schedule from cron.job where jobname like 'pcp-%' order by jobname`;
    const missing = cronJobs.filter((name) => !jobs.some((job) => job.jobname === name));
    if (missing.length) {
      throw new Error(
        `The pg_cron jobs ${missing.join(", ")} are missing: apply the migrations first (pnpm db:migrate).`,
      );
    }
    for (const job of jobs) console.log(`Scheduled: ${job.jobname} (${job.schedule} UTC)`);

    const functionUrl = (name: string) =>
      `${required("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")}/functions/v1/${name}`;
    const urlCreated = await ensureVaultSecret(
      sql,
      "pcp_jobs_function_url",
      functionUrl("jobs-storage-cleanup"),
      "Storage cleanup Edge Function (scheduled jobs, migration 0033)",
    );
    const pushUrlCreated = await ensureVaultSecret(
      sql,
      "pcp_push_function_url",
      functionUrl("push-send"),
      "Push sender Edge Function (push notifications, migration 0035)",
    );
    const secretCreated = await ensureVaultSecret(
      sql,
      "pcp_jobs_secret",
      randomBytes(32).toString("base64url"),
      "Shared secret between pg_cron (pg_net) and the jobs Edge Function",
    );
    console.log(
      `Vault: pcp_jobs_function_url ${urlCreated ? "created" : "kept"}, pcp_push_function_url ${pushUrlCreated ? "created" : "kept"}, pcp_jobs_secret ${secretCreated ? "created" : "kept"}.`,
    );

    if (process.argv.includes("--no-deploy")) {
      console.log(
        "--no-deploy: the Edge Functions and their secrets are left for pnpm jobs:setup.",
      );
      return;
    }

    for (const name of functionNames) {
      supabase([
        "functions",
        "deploy",
        name,
        `--remote=${ref}`,
        "--use-api",
        "--no-verify-jwt",
        "--yes",
      ]);
    }

    const secret = await vaultSecret(sql, "pcp_jobs_secret");
    if (!secret) throw new Error("pcp_jobs_secret is not readable from Vault.");
    const folder = mkdtempSync(resolve(tmpdir(), "pcp-jobs-"));
    const file = resolve(folder, "secrets.env");
    try {
      const expoToken = process.env.EXPO_ACCESS_TOKEN?.trim();
      writeFileSync(
        file,
        `PCP_JOBS_SECRET=${secret}\n${expoToken ? `EXPO_ACCESS_TOKEN=${expoToken}\n` : ""}`,
        { mode: 0o600 },
      );
      supabase(["secrets", "set", `--remote=${ref}`, `--env-file=${file}`, "--yes"]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    console.log(
      `Edge Functions deployed and given PCP_JOBS_SECRET${process.env.EXPO_ACCESS_TOKEN?.trim() ? " and EXPO_ACCESS_TOKEN" : " (no EXPO_ACCESS_TOKEN in .env.local: Expo's enhanced push security must stay off)"}. Scheduled jobs and push are set up.`,
    );
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
