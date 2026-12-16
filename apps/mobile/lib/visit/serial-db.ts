import type { SqlDb, SqlValue } from "./sql";

/** One SQLite connection, as the driver gives it (expo-sqlite in the app, node:sqlite in tests). */
export type RawConnection = {
  exec(sql: string): Promise<void>;
  run(sql: string, params: SqlValue[]): Promise<void>;
  all<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params: SqlValue[]): Promise<T | null>;
};

/**
 * The connection settings, run once when the app opens its database:
 * - WAL: readers never wait for the writer, and a commit is one append (fewer fsyncs).
 * - busy_timeout: should another connection hold the write lock (a background task in a second
 *   JavaScript runtime, a migration), SQLite waits up to 5 s instead of failing at once with
 *   "database is locked".
 */
export const connectionPragmas = "PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;";

/**
 * The app's one database handle (field app PR 4 fix, decided 2026-12-16). Everything goes
 * through one FIFO queue on one connection, so a statement never lands inside another caller's
 * transaction and two writers never meet: a screen's save waits for the sync's write (a few
 * milliseconds) instead of failing with "database is locked".
 *
 * expo-sqlite's withExclusiveTransactionAsync opened a second connection for every transaction;
 * any write on the main connection meanwhile failed with "database is locked" (the cause of the
 * error seen when tapping quickly through a checklist, 2026-12-16).
 *
 * Inside `transaction`, use only the `tx` handle it passes: the outer handle waits for the
 * transaction to end, so calling it from inside would never return.
 */
export function createSerialDb(raw: RawConnection): SqlDb {
  let tail: Promise<unknown> = Promise.resolve();

  /** Runs `task` after everything queued before it; a failure does not stop the queue. */
  function queued<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task);
    tail = result.catch(() => undefined);
    return result;
  }

  const inTransaction: SqlDb = {
    exec: (sql) => raw.exec(sql),
    run: (sql, params = []) => raw.run(sql, params),
    all: (sql, params = []) => raw.all(sql, params),
    first: (sql, params = []) => raw.first(sql, params),
    transaction: () => Promise.reject(new Error("nested transaction")),
  };

  return {
    exec: (sql) => queued(() => raw.exec(sql)),
    run: (sql, params = []) => queued(() => raw.run(sql, params)),
    all: (sql, params = []) => queued(() => raw.all(sql, params)),
    first: (sql, params = []) => queued(() => raw.first(sql, params)),
    transaction: (fn) =>
      queued(async () => {
        // IMMEDIATE takes the write lock at the start (waiting up to busy_timeout for another
        // connection), so the transaction never fails half-way when it starts writing.
        await raw.exec("BEGIN IMMEDIATE");
        try {
          const result = await fn(inTransaction);
          await raw.exec("COMMIT");
          return result;
        } catch (error) {
          try {
            await raw.exec("ROLLBACK");
          } catch {
            // SQLite may already have rolled back; the original error counts.
          }
          throw error;
        }
      }),
  };
}
