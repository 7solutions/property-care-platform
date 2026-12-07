/**
 * Development seed: one tenant and one admin user.
 *
 *   pnpm db:seed
 *
 * Reads the root .env.local. Creates the Supabase Auth user through the admin API,
 * then the tenant and the admin profile. Safe to run again. Never runs with APP_ENV=production.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { createDb } from "./client";
import { profiles, tenant } from "./schema";

const envFile = resolve(process.cwd(), "../../.env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see .env.example).`);
  return value;
}

async function findAuthUserId(supabase: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const match = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (match) return match.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function main() {
  if (process.env.APP_ENV === "production") {
    throw new Error("Refusing to seed with APP_ENV=production.");
  }
  const email = required("SEED_ADMIN_EMAIL");
  const password = required("SEED_ADMIN_PASSWORD");
  const tenantName = process.env.SEED_TENANT_NAME || "Pazikuća (development)";

  const supabase = createClient(
    required("NEXT_PUBLIC_SUPABASE_URL"),
    required("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const db = createDb(required("DATABASE_URL"));

  try {
    let [existingTenant] = await db.select().from(tenant).where(eq(tenant.name, tenantName));
    if (!existingTenant) {
      const id = crypto.randomUUID();
      [existingTenant] = await db
        .insert(tenant)
        .values({ id, tenantId: id, name: tenantName })
        .returning();
      console.log(`created tenant "${tenantName}"`);
    }
    const tenantId = existingTenant!.id;

    let userId = await findAuthUserId(supabase, email);
    if (!userId) {
      const { data, error } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error) throw error;
      userId = data.user.id;
      console.log(`created auth user ${email}`);
    }

    const inserted = await db
      .insert(profiles)
      .values({ id: userId, tenantId, fullName: "Administrator", email, role: "admin" })
      .onConflictDoNothing({ target: profiles.id })
      .returning({ id: profiles.id });
    console.log(
      inserted.length ? `created admin profile for ${email}` : `admin profile for ${email} exists`,
    );
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
