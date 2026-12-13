/**
 * Development seed for manual testing of staff and scheduling: one dispatcher (can log in, sets
 * up two-factor login on first login) and one technician, in the development tenant. With
 * SEED_TECHNICIAN_PASSWORD set the technician can log in too (sets up two-factor login on the
 * web, then signs in to the field app); without it the technician waits for an invite, like a
 * technician the office has just created.
 *
 *   pnpm db:seed:staff
 *
 * Reads the root .env.local (SEED_DISPATCHER_*, SEED_TECHNICIAN_*, SEED_TENANT_NAME). Creates
 * the auth users through the admin API, then their profiles. Safe to run again: existing users
 * and profiles are left as they are. Runs only with APP_ENV=development.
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

type SeedStaff = {
  email: string;
  fullName: string;
  role: "dispatcher" | "technician";
  /** Null: no password yet, the user waits for an invite. */
  password: string | null;
};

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

async function ensureStaff(
  supabase: SupabaseClient,
  db: ReturnType<typeof createDb>,
  tenantId: string,
  member: SeedStaff,
) {
  const email = member.email.toLowerCase();
  let userId = await findAuthUserId(supabase, email);
  if (!userId) {
    const { data, error } = await supabase.auth.admin.createUser(
      member.password
        ? { email, password: member.password, email_confirm: true }
        : { email, email_confirm: false },
    );
    if (error) throw error;
    userId = data.user.id;
    console.log(`created auth user ${email}`);
  }

  const inserted = await db
    .insert(profiles)
    .values({ id: userId, tenantId, fullName: member.fullName, email, role: member.role })
    .onConflictDoNothing({ target: profiles.id })
    .returning({ id: profiles.id });
  if (inserted.length) {
    console.log(`created ${member.role} profile for ${email}`);
    return;
  }
  const [existing] = await db.select().from(profiles).where(eq(profiles.id, userId));
  if (existing?.tenantId !== tenantId || existing.role !== member.role || existing.deletedAt) {
    console.warn(
      `profile for ${email} exists with another tenant, role or as removed; left unchanged`,
    );
  } else {
    console.log(`${member.role} profile for ${email} exists`);
  }
}

async function main() {
  if (process.env.APP_ENV !== "development") {
    throw new Error("Refusing to seed staff unless APP_ENV=development.");
  }
  const staff: SeedStaff[] = [
    {
      email: required("SEED_DISPATCHER_EMAIL"),
      fullName: process.env.SEED_DISPATCHER_NAME || "Dispečer (test)",
      role: "dispatcher",
      password: required("SEED_DISPATCHER_PASSWORD"),
    },
    {
      email: required("SEED_TECHNICIAN_EMAIL"),
      fullName: process.env.SEED_TECHNICIAN_NAME || "Tehničar (test)",
      role: "technician",
      password: process.env.SEED_TECHNICIAN_PASSWORD || null,
    },
  ];
  if (staff[0]!.email.toLowerCase() === staff[1]!.email.toLowerCase()) {
    throw new Error("SEED_DISPATCHER_EMAIL and SEED_TECHNICIAN_EMAIL must differ.");
  }
  const tenantName = process.env.SEED_TENANT_NAME || "Pazikuća (development)";

  const supabase = createClient(
    required("NEXT_PUBLIC_SUPABASE_URL"),
    required("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const db = createDb(required("DATABASE_URL"));
  try {
    const [found] = await db.select().from(tenant).where(eq(tenant.name, tenantName));
    if (!found) throw new Error(`Tenant "${tenantName}" not found. Run pnpm db:seed first.`);
    for (const member of staff) await ensureStaff(supabase, db, found.id, member);
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
