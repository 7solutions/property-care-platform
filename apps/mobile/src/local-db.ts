import * as SQLite from "expo-sqlite";
import { connectionPragmas, createSerialDb } from "../lib/visit/serial-db";
import { migrateLocalDb, type SqlDb, type SqlValue } from "../lib/visit/sql";

let opened: Promise<SqlDb> | null = null;

/**
 * The app's local database (expo-sqlite, decided 2026-12-09): visit drafts and their commands,
 * the copy of the orders, scoped by user. Access details are never stored here.
 *
 * One connection for the whole JavaScript runtime (the screens, the queue, the order sync and
 * the background task all get it through src/field.ts), in WAL mode with a busy timeout, and
 * every statement and transaction goes through one queue (lib/visit/serial-db.ts, decided
 * 2026-12-16). Transactions are BEGIN IMMEDIATE on that same connection; expo-sqlite's
 * withExclusiveTransactionAsync is not used: it opens a second connection per transaction,
 * which made other writes fail with "database is locked".
 */
export function openLocalDb(): Promise<SqlDb> {
  opened ??= (async () => {
    const database = await SQLite.openDatabaseAsync("field.db");
    await database.execAsync(connectionPragmas);
    const db = createSerialDb({
      exec: (sql) => database.execAsync(sql),
      run: async (sql, params: SqlValue[]) => {
        await database.runAsync(sql, params);
      },
      all: <T>(sql: string, params: SqlValue[]) => database.getAllAsync<T>(sql, params),
      first: <T>(sql: string, params: SqlValue[]) => database.getFirstAsync<T>(sql, params),
    });
    await migrateLocalDb(db);
    return db;
  })();
  // A failed open (e.g. storage full) is tried again by the next caller.
  opened.catch(() => {
    opened = null;
  });
  return opened;
}
