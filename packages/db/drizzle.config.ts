import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

// Load the repo-level .env.local when present (never committed).
// drizzle-kit runs from packages/db and loads this file as CommonJS, so use cwd.
const envFile = resolve(process.cwd(), "../../.env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.");
}

// Migrations run only against local or development databases (CLAUDE.md, rule 2).
if (process.env.APP_ENV === "production") {
  throw new Error("Refusing to run drizzle-kit with APP_ENV=production.");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dbCredentials: { url },
  // Supabase owns its roles (anon, authenticated, ...); never create or drop them.
  entities: { roles: { provider: "supabase" } },
  strict: true,
  verbose: true,
});
