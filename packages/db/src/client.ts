import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/** Create a database client. Call once per process and reuse it. */
export function createDb(databaseUrl: string) {
  // prepare: false keeps it compatible with the Supabase transaction pooler.
  const sql = postgres(databaseUrl, { prepare: false });
  return drizzle(sql, { schema });
}

export type Db = ReturnType<typeof createDb>;
