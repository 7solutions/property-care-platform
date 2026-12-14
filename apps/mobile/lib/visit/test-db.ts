import { DatabaseSync } from "node:sqlite";
import { migrateLocalDb, type SqlDb } from "./sql";

/** An in-memory SQLite database for tests (node:sqlite), migrated like the app's. */
export async function createTestLocalDb(): Promise<SqlDb & { close(): void }> {
  const raw = new DatabaseSync(":memory:");
  let depth = 0;
  const db: SqlDb & { close(): void } = {
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, params = []) {
      raw.prepare(sql).run(...params);
    },
    async all<T>(sql: string, params: (string | number | null)[] = []) {
      return raw.prepare(sql).all(...params) as T[];
    },
    async first<T>(sql: string, params: (string | number | null)[] = []) {
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async transaction(fn) {
      if (depth > 0) throw new Error("nested transaction");
      depth++;
      raw.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(db);
        raw.exec("COMMIT");
        return result;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      } finally {
        depth--;
      }
    },
    close: () => raw.close(),
  };
  await migrateLocalDb(db);
  return db;
}
