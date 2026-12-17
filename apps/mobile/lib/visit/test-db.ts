import { DatabaseSync } from "node:sqlite";
import { createSerialDb } from "./serial-db";
import { migrateLocalDb, type SqlDb } from "./sql";

/**
 * An in-memory SQLite database for tests (node:sqlite), behind the same queue as the app's
 * (lib/visit/serial-db.ts) and migrated like it. `interleave` makes every statement yield to the
 * event loop first (as the native driver does), so concurrent callers really interleave.
 */
export async function createTestLocalDb(
  options: { interleave?: boolean } = {},
): Promise<SqlDb & { close(): void }> {
  const raw = new DatabaseSync(":memory:");
  const pause = () =>
    options.interleave ? new Promise<void>((resolve) => setImmediate(resolve)) : undefined;
  const db = createSerialDb({
    async exec(sql) {
      await pause();
      raw.exec(sql);
    },
    async run(sql, params) {
      await pause();
      raw.prepare(sql).run(...params);
    },
    async all<T>(sql: string, params: (string | number | null)[]) {
      await pause();
      return raw.prepare(sql).all(...params) as T[];
    },
    async first<T>(sql: string, params: (string | number | null)[]) {
      await pause();
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
  });
  await migrateLocalDb(db);
  return Object.assign(db, { close: () => raw.close() });
}
