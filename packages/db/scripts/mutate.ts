/**
 * Mutation checks for migrations: each mutation breaks one rule in a migration's SQL, and the
 * tests must then fail ("killed"). A mutation the tests miss ("SURVIVED") is a missing test.
 *
 *   pnpm --filter @pcp/db mutate <set> [--only 3,6-14] [--skip-baseline]
 *
 * <set> is a file in scripts/mutations/ (without .ts), e.g. 0027-field-app.
 *
 * The real migration files are never written. Each mutation runs on a copy of
 * packages/db/migrations in a temporary directory, and the tests load that copy
 * (PCP_TEST_MIGRATIONS_DIR, read by test/harness.ts). An interrupted run leaves at most a
 * temporary directory behind. The runner also checks before and after that every real
 * migration file is byte for byte unchanged, and fails if one is not.
 *
 * Not part of CI: a full set takes about a minute per mutation.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type Mutation = {
  name: string;
  /** Text that must occur exactly once in the migration. */
  search: string;
  replace: string;
};

export type MutationSet = {
  /** The migration's tag, e.g. "0027_field_app_technician_access". */
  migration: string;
  /** Test files (relative to packages/db) that must kill every mutation. */
  tests: string[];
  mutations: Mutation[];
};

const packageDir = resolve(import.meta.dirname, "..");
const migrationsDir = resolve(packageDir, "migrations");

function hashTree(dir: string): Map<string, string> {
  const hashes = new Map<string, string>();
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else
        hashes.set(
          relative(dir, path),
          createHash("sha256").update(readFileSync(path)).digest("hex"),
        );
    }
  };
  walk(dir);
  return hashes;
}

function sameTree(a: Map<string, string>, b: Map<string, string>): string[] {
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
  return changed.sort();
}

function parseOnly(value: string | undefined, count: number): number[] {
  if (!value) return [...Array(count).keys()];
  return value.split(",").flatMap((part) => {
    const [from, to] = part.split("-").map(Number);
    if (from === undefined || Number.isNaN(from)) throw new Error(`Bad --only: ${value}`);
    const last = to === undefined || Number.isNaN(to) ? from : to;
    return Array.from({ length: last - from + 1 }, (_, i) => from + i).filter((i) => i < count);
  });
}

/** Runs the set's tests against a migrations folder; true when they pass. */
function testsPass(set: MutationSet, folder: string): boolean {
  // Vitest's own entry point with this Node: no shell, so no argument is ever re-parsed.
  const vitest = resolve(
    dirname(createRequire(resolve(packageDir, "package.json")).resolve("vitest/package.json")),
    "vitest.mjs",
  );
  const result = spawnSync(process.execPath, [vitest, "run", "--bail", "1", ...set.tests], {
    cwd: packageDir,
    env: { ...process.env, PCP_TEST_MIGRATIONS_DIR: folder },
    stdio: "pipe",
  });
  if (result.error) throw result.error;
  return result.status === 0;
}

/** A copy of the migrations outside packages/db/migrations, with `sql` as the migration. */
function copyWith(set: MutationSet, sql: string | null): string {
  const folder = mkdtempSync(join(tmpdir(), "pcp-mutant-"));
  cpSync(migrationsDir, folder, { recursive: true });
  if (sql !== null) writeFileSync(join(folder, `${set.migration}.sql`), sql);
  return folder;
}

async function main() {
  const args = process.argv.slice(2);
  const name = args.find((a) => !a.startsWith("--"));
  if (!name)
    throw new Error("Usage: pnpm --filter @pcp/db mutate <set> [--only 3,6-14] [--skip-baseline]");
  const onlyIndex = args.indexOf("--only");
  const only = onlyIndex >= 0 ? args[onlyIndex + 1] : undefined;
  const setFile = resolve(import.meta.dirname, "mutations", `${name}.ts`);
  if (!existsSync(setFile)) throw new Error(`No mutation set ${setFile}`);
  const set = ((await import(pathToFileURL(setFile).href)) as { default: MutationSet }).default;

  const migrationFile = join(migrationsDir, `${set.migration}.sql`);
  const pristine = readFileSync(migrationFile, "utf8");
  const before = hashTree(migrationsDir);
  console.log(`migration ${set.migration}: sha256 ${before.get(`${set.migration}.sql`)}`);

  const temporary: string[] = [];
  const cleanUp = () => {
    for (const folder of temporary.splice(0)) rmSync(folder, { recursive: true, force: true });
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      cleanUp();
      process.exit(130);
    });
  }

  const survivors: string[] = [];
  try {
    if (!args.includes("--skip-baseline")) {
      const folder = copyWith(set, null);
      temporary.push(folder);
      const ok = testsPass(set, folder);
      cleanUp();
      if (!ok) throw new Error("The tests fail without any mutation: fix them first.");
      console.log("baseline: tests pass");
    }
    for (const i of parseOnly(only, set.mutations.length)) {
      const mutation = set.mutations[i]!;
      const count = pristine.split(mutation.search).length - 1;
      if (count !== 1) {
        console.log(`${i} ${mutation.name}: PATTERN FOUND ${count} TIMES`);
        survivors.push(`${i} ${mutation.name} (pattern)`);
        continue;
      }
      const folder = copyWith(set, pristine.replace(mutation.search, mutation.replace));
      temporary.push(folder);
      const survived = testsPass(set, folder);
      cleanUp();
      if (survived) survivors.push(`${i} ${mutation.name}`);
      console.log(`${i} ${mutation.name}: ${survived ? "SURVIVED" : "killed"}`);
    }
  } finally {
    cleanUp();
    const changed = sameTree(before, hashTree(migrationsDir));
    if (changed.length) {
      console.error(`REAL MIGRATION FILES CHANGED DURING THE RUN: ${changed.join(", ")}`);
      process.exitCode = 2;
    } else {
      console.log("real migration files unchanged (sha256 checked)");
    }
  }
  console.log(survivors.length === 0 ? "ALL KILLED" : `SURVIVORS: ${survivors.join("; ")}`);
  if (survivors.length && !process.exitCode) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
