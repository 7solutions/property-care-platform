/**
 * Sets up the scheduled jobs on the development project (decided 2026-12-17, migration 0033):
 *
 *   pnpm dlx --allow-build=supabase supabase@3.6.0 login   (once per machine)
 *   pnpm jobs:setup
 *
 * 0. Refuses unless DATABASE_URL and NEXT_PUBLIC_SUPABASE_URL are the same Supabase project.
 * 1. Marks the database as development (app.deployment), unless it is marked already. A database
 *    marked anything else is refused, so is APP_ENV other than development.
 * 2. Checks that migration 0033 scheduled the jobs (pg_cron).
 * 3. Puts the Edge Function's URL and a new random secret into Vault (pcp_jobs_function_url,
 *    pcp_jobs_secret), unless they exist.
 * 4. Deploys the Edge Function jobs-storage-cleanup (Supabase CLI, bundled by the API, no Docker).
 * 5. Gives the function the same secret (PCP_JOBS_SECRET), read from Vault and passed through a
 *    temporary file that is deleted at once. No secret is ever printed.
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
const functionName = "jobs-storage-cleanup";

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
    if (jobs.length !== 5) {
      throw new Error(
        "The pg_cron jobs are missing: apply migration 0033 first (pnpm db:migrate).",
      );
    }
    for (const job of jobs) console.log(`Scheduled: ${job.jobname} (${job.schedule} UTC)`);

    const url = `${required("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")}/functions/v1/${functionName}`;
    const urlCreated = await ensureVaultSecret(
      sql,
      "pcp_jobs_function_url",
      url,
      "Storage cleanup Edge Function (scheduled jobs, migration 0033)",
    );
    const secretCreated = await ensureVaultSecret(
      sql,
      "pcp_jobs_secret",
      randomBytes(32).toString("base64url"),
      "Shared secret between pg_cron (pg_net) and the jobs Edge Function",
    );
    console.log(
      `Vault: pcp_jobs_function_url ${urlCreated ? "created" : "kept"}, pcp_jobs_secret ${secretCreated ? "created" : "kept"}.`,
    );

    if (process.argv.includes("--no-deploy")) {
      console.log("--no-deploy: the Edge Function and its secret are left for pnpm jobs:setup.");
      return;
    }

    supabase([
      "functions",
      "deploy",
      functionName,
      `--remote=${ref}`,
      "--use-api",
      "--no-verify-jwt",
      "--yes",
    ]);

    const secret = await vaultSecret(sql, "pcp_jobs_secret");
    if (!secret) throw new Error("pcp_jobs_secret is not readable from Vault.");
    const folder = mkdtempSync(resolve(tmpdir(), "pcp-jobs-"));
    const file = resolve(folder, "secrets.env");
    try {
      writeFileSync(file, `PCP_JOBS_SECRET=${secret}\n`, { mode: 0o600 });
      supabase(["secrets", "set", `--remote=${ref}`, `--env-file=${file}`, "--yes"]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    console.log("Edge Function deployed and given PCP_JOBS_SECRET. Scheduled jobs are set up.");
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
