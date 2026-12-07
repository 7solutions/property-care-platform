/**
 * Development seed: one tenant, its admin user and optionally a second admin
 * (SEED_SECOND_ADMIN_*, e.g. to test resetting another admin's two-factor login), plus
 * development values for areas, packages and the price list.
 *
 *   pnpm db:seed
 *
 * Reads the root .env.local. Creates the Supabase Auth users through the admin API,
 * then the tenant and the admin profiles. Safe to run again. Never runs with APP_ENV=production.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PgColumn } from "drizzle-orm/pg-core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { createDb } from "./client";
import { area, profiles, serviceCatalogItem, servicePackage, servicePrice, tenant } from "./schema";

const envFile = resolve(process.cwd(), "../../.env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see .env.example).`);
  return value;
}

interface SeedAdmin {
  email: string;
  password: string;
  fullName: string;
}

/** The second admin is optional: set all of its variables or none. */
function secondAdmin(): SeedAdmin | null {
  const names = [
    "SEED_SECOND_ADMIN_EMAIL",
    "SEED_SECOND_ADMIN_NAME",
    "SEED_SECOND_ADMIN_PASSWORD",
  ] as const;
  if (names.every((name) => !process.env[name])) return null;
  const [email, fullName, password] = names.map(required) as [string, string, string];
  return { email, fullName, password };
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

async function ensureAdmin(
  supabase: SupabaseClient,
  db: ReturnType<typeof createDb>,
  tenantId: string,
  { email, password, fullName }: SeedAdmin,
) {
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
    .values({ id: userId, tenantId, fullName, email, role: "admin" })
    .onConflictDoNothing({ target: profiles.id })
    .returning({ id: profiles.id });
  console.log(
    inserted.length ? `created admin profile for ${email}` : `admin profile for ${email} exists`,
  );
}

// DEVELOPMENT VALUES (decided 2026-12-07), not the company's real prices: the admin sets
// those in the portal (Postavke > Paketi, Cjenovnik). Final prices the customer pays.
const devAreas = ["Gradiška", "Laktaši", "Banja Luka", "Prijedor"];
const devPackages = [
  {
    name: "Basic",
    visitsPerMonth: 1,
    priceCents: 3900,
    includedServices: ["Kontrolni obilazak", "Provjetravanje", "Foto izvještaj"],
  },
  {
    name: "Comfort",
    visitsPerMonth: 2,
    priceCents: 7900,
    includedServices: [
      "Kontrolni obilazak",
      "Provjetravanje",
      "Foto izvještaj",
      "Pregled nakon nevremena",
    ],
  },
  {
    name: "Premium",
    visitsPerMonth: 4,
    priceCents: 14900,
    includedServices: [
      "Kontrolni obilazak",
      "Provjetravanje",
      "Foto izvještaj",
      "Pregled nakon nevremena",
      "Očitanje brojila",
      "Preuzimanje pošte",
    ],
  },
];
const devServices = [
  { name: "Dodatna posjeta", unit: "visit", priceCents: 3000 },
  { name: "Košenje trave", unit: "visit", priceCents: 4000 },
  { name: "Generalno čišćenje", unit: "flat", priceCents: 12000 },
  { name: "Priprema za dolazak", unit: "flat", priceCents: 8000 },
  { name: "Izlazak na teren", unit: "flat", priceCents: 6000 },
] as const;

/** Adds what is missing, matched by name (case ignored); never changes existing rows. */
async function seedCatalog(db: ReturnType<typeof createDb>, tenantId: string) {
  const byName = (
    table: { tenantId: PgColumn; name: PgColumn; deletedAt: PgColumn },
    name: string,
  ) =>
    and(
      eq(table.tenantId, tenantId),
      sql`lower(${table.name}) = lower(${name})`,
      isNull(table.deletedAt),
    );

  const areaIds: string[] = [];
  for (const [index, name] of devAreas.entries()) {
    let [row] = await db.select({ id: area.id }).from(area).where(byName(area, name));
    if (!row) {
      [row] = await db
        .insert(area)
        .values({ tenantId, name, sortOrder: index + 1 })
        .returning({ id: area.id });
      console.log(`created area ${name}`);
    }
    areaIds.push(row!.id);
  }

  for (const [index, pkg] of devPackages.entries()) {
    const [row] = await db
      .select({ id: servicePackage.id })
      .from(servicePackage)
      .where(byName(servicePackage, pkg.name));
    if (!row) {
      await db.insert(servicePackage).values({ tenantId, ...pkg, sortOrder: index + 1 });
      console.log(`created package ${pkg.name} (development price)`);
    }
  }

  for (const [index, service] of devServices.entries()) {
    let [item] = await db
      .select({ id: serviceCatalogItem.id })
      .from(serviceCatalogItem)
      .where(byName(serviceCatalogItem, service.name));
    if (!item) {
      [item] = await db
        .insert(serviceCatalogItem)
        .values({ tenantId, name: service.name, unit: service.unit, sortOrder: index + 1 })
        .returning({ id: serviceCatalogItem.id });
      console.log(`created service ${service.name}`);
    }
    for (const areaId of areaIds) {
      await db
        .insert(servicePrice)
        .values({ tenantId, itemId: item!.id, areaId, priceCents: service.priceCents })
        .onConflictDoNothing({
          target: [servicePrice.itemId, servicePrice.areaId],
          where: sql`${servicePrice.deletedAt} is null`,
        });
    }
  }
}

async function main() {
  if (process.env.APP_ENV === "production") {
    throw new Error("Refusing to seed with APP_ENV=production.");
  }
  const admins: SeedAdmin[] = [
    {
      email: required("SEED_ADMIN_EMAIL"),
      password: required("SEED_ADMIN_PASSWORD"),
      fullName: "Administrator",
    },
  ];
  const second = secondAdmin();
  if (second) {
    if (second.email.toLowerCase() === admins[0]!.email.toLowerCase()) {
      throw new Error("SEED_SECOND_ADMIN_EMAIL must differ from SEED_ADMIN_EMAIL.");
    }
    admins.push(second);
  }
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

    for (const admin of admins) {
      await ensureAdmin(supabase, db, tenantId, admin);
    }
    await seedCatalog(db, tenantId);
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
