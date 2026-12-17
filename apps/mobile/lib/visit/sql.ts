/** A value SQLite stores. */
export type SqlValue = string | number | null;

/**
 * The little of SQLite the visit store needs. The app implements it with expo-sqlite
 * (src/local-db.ts); the tests with node:sqlite, so the store's real SQL is tested in Node.
 */
export type SqlDb = {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
  /**
   * Runs `fn` in one write transaction: all of it is stored, or none. Inside, use only `tx`
   * (lib/visit/serial-db.ts).
   */
  transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T>;
};

/**
 * The local tables. Every row belongs to one signed-in user (user_id), so another technician on
 * the same phone never sees or sends it. Room ids are '' for "no room", so they can be part of
 * a primary key. Versioned with PRAGMA user_version; add a step for every change.
 */
const steps: string[] = [
  `
  CREATE TABLE visit (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    started_at TEXT,
    start_latitude REAL,
    start_longitude REAL,
    time_spent_minutes INTEGER,
    submitted_at TEXT,
    blocked TEXT,
    order_json TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, order_id)
  );
  CREATE TABLE camera_target (
    user_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    photo_id TEXT NOT NULL,
    item_id TEXT,
    room_id TEXT,
    meter_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE visit_answer (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    result TEXT NOT NULL,
    note TEXT,
    urgency TEXT,
    resolved_on_site INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, order_id, item_id, room_id)
  );
  CREATE TABLE visit_reading (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    id TEXT NOT NULL,
    meter_id TEXT NOT NULL,
    value TEXT NOT NULL,
    photo_id TEXT,
    read_at TEXT NOT NULL,
    warning TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, order_id, meter_id)
  );
  CREATE TABLE visit_photo (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    id TEXT NOT NULL,
    item_id TEXT,
    room_id TEXT,
    meter_id TEXT,
    file_uri TEXT,
    taken_at TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE command (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE INDEX command_queue ON command (user_id, state, seq);
  `,
  // Field app PR 3b: the copy of the assigned orders (FA-04), the sync cursor, the office's
  // changes the technician has not dismissed yet, when a waiting command is tried next, and
  // photos removed before submit (the row stays until the DELETE is sent, for its file).
  // Order details never contain access details (they are not part of the detail).
  `
  CREATE TABLE order_cache (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    detail TEXT NOT NULL,
    PRIMARY KEY (user_id, order_id)
  );
  CREATE TABLE sync_state (
    user_id TEXT PRIMARY KEY,
    cursor TEXT,
    synced_at TEXT,
    me TEXT
  );
  CREATE TABLE office_change (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    fields TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, order_id)
  );
  ALTER TABLE command ADD COLUMN next_attempt_at TEXT;
  ALTER TABLE visit_photo ADD COLUMN removed_at TEXT;
  `,
  // Field app PR 4: the last published visits of an open order's property (findings and meter
  // readings only), kept with the order and removed with it.
  `
  CREATE TABLE order_history (
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    history TEXT NOT NULL,
    PRIMARY KEY (user_id, order_id)
  );
  `,
];

/** Brings the local database to the current version (idempotent). */
export async function migrateLocalDb(db: SqlDb): Promise<void> {
  const row = await db.first<{ user_version: number }>("PRAGMA user_version");
  const version = row?.user_version ?? 0;
  for (let index = version; index < steps.length; index++) {
    await db.transaction(async (tx) => {
      await tx.exec(steps[index]!);
      await tx.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
}
