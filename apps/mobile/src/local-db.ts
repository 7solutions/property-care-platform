import * as SQLite from "expo-sqlite";
import { migrateLocalDb, type SqlDb, type SqlValue } from "../lib/visit/sql";

type Connection = Pick<
  SQLite.SQLiteDatabase,
  "execAsync" | "runAsync" | "getAllAsync" | "getFirstAsync"
>;

function wrap(connection: Connection, transaction: SqlDb["transaction"]): SqlDb {
  return {
    exec: (sql) => connection.execAsync(sql),
    run: async (sql, params: SqlValue[] = []) => {
      await connection.runAsync(sql, params);
    },
    all: <T>(sql: string, params: SqlValue[] = []) => connection.getAllAsync<T>(sql, params),
    first: <T>(sql: string, params: SqlValue[] = []) => connection.getFirstAsync<T>(sql, params),
    transaction,
  };
}

let opened: Promise<SqlDb> | null = null;

/**
 * The app's local database (expo-sqlite, decided 2026-12-09): the visit drafts and their
 * commands, scoped by user. Writes that belong together run in an exclusive transaction
 * (withExclusiveTransactionAsync), so the queue and the screens never interleave inside one.
 * Access details are never stored here.
 */
export function openLocalDb(): Promise<SqlDb> {
  opened ??= (async () => {
    const database = await SQLite.openDatabaseAsync("field.db");
    const db: SqlDb = wrap(database, async (fn) => {
      let result: Awaited<ReturnType<typeof fn>> | undefined;
      await database.withExclusiveTransactionAsync(async (txn) => {
        result = await fn(
          wrap(txn, () => {
            throw new Error("nested transaction");
          }),
        );
      });
      return result as Awaited<ReturnType<typeof fn>>;
    });
    await migrateLocalDb(db);
    return db;
  })();
  return opened;
}
