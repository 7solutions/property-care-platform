// End-to-end check of the map module, PR A (migration 0036, decided 2026-12-21), against the
// development project and a running portal, as temporary users in the development tenant: the
// office location as a tenant setting (admins only, validated, audited), GET /api/v1/me with it,
// the field order list with the properties' GPS, and today's suggested visit order computed by
// the app's own code from what the API returns, with "Ruta dana". It also loads the map's style
// as the app does (EXPO_PUBLIC_MAP_STYLE_URL in apps/mobile/.env.local, else OpenFreeMap's
// Liberty), one vector tile over Gradiška and the OpenStreetMap credit the map must show; no key
// is needed. The development tenant's office location
// is put back afterwards; the users, customer, properties and orders it made are removed.
// Prints no keys, secrets, tokens or passwords.
//
// Run from the repo root: pnpm e2e:map (APP_ENV=development in .env.local; the portal at
// http://localhost:3000, or set E2E_PORTAL). See docs/runbook.md, "Map (OpenFreeMap, field app)".
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows without generated types */
import {
  PROPERTY_TIME_ZONE,
  defaultMapStyleUrl,
  distanceKm,
  fieldOrderListSchema,
  localDate,
  localToUtc,
  mapAttribution,
  meSchema,
  routeNavigationUrl,
} from "@pcp/shared";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { remainingStops, todayRoute } from "../lib/map/route";

process.loadEnvFile(fileURLToPath(new URL("../../../.env.local", import.meta.url)));
if (process.env.APP_ENV !== "development") throw new Error("development only");
const mobileEnv = fileURLToPath(new URL("../.env.local", import.meta.url));
// The style the app uses: its EXPO_PUBLIC_MAP_STYLE_URL, else the default (lib/config.ts).
const mapStyleUrl =
  (existsSync(mobileEnv)
    ? (await import("node:util"))
        .parseEnv((await import("node:fs")).readFileSync(mobileEnv, "utf8"))
        .EXPO_PUBLIC_MAP_STYLE_URL?.trim()
    : undefined) || defaultMapStyleUrl;
// OpenFreeMap asks automated clients for a User-Agent of their own.
const mapRequest = { headers: { "user-agent": "pcp-e2e-map/1" } };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, opts);
const portal = process.env.E2E_PORTAL ?? "http://localhost:3000";

function base32Decode(s: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
const serverDate = (
  await fetch(`${url}/auth/v1/health`, { headers: { apikey: anon } })
).headers.get("date")!;
const skewMs = Date.now() - new Date(serverDate).getTime();
const serverNow = () => Date.now() - skewMs;
function totp(secret: string) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(serverNow() / 1000 / 30)));
  const h = createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}
let failures = 0;
function check(label: string, ok: unknown, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}
const must = (r: { data: any; error: any }, what: string) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const { data: seedProfile } = await admin
  .from("profiles")
  .select("tenant_id")
  .eq("email", process.env.SEED_ADMIN_EMAIL)
  .single();
const tenantId: string = seedProfile.tenant_id;
const tag = randomBytes(4).toString("hex");
const users: string[] = [];

/** A signed-in staff member with two-factor login (aal2). */
async function person(role: string) {
  const password = randomBytes(18).toString("base64url");
  const email = `map-e2e-${role}-${users.length}-${tag}@example.com`;
  const created = must(
    await admin.auth.admin.createUser({ email, password, email_confirm: true }),
    "create user",
  );
  users.push(created.user.id);
  must(
    await admin.from("profiles").insert({
      id: created.user.id,
      tenant_id: tenantId,
      full_name: `E2E ${role} ${tag}`,
      email,
      role,
    }),
    "profile",
  );
  const sb = createClient(url, anon, opts);
  must(await sb.auth.signInWithPassword({ email, password }), "sign-in");
  const enrolled = must(
    await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `e2e-${tag}` }),
    "enroll",
  );
  let verified = await sb.auth.mfa.challengeAndVerify({
    factorId: enrolled.id,
    code: totp(enrolled.totp.secret),
  });
  if (verified.error) {
    await new Promise((r) => setTimeout(r, 31_000 - (serverNow() % 30_000)));
    verified = await sb.auth.mfa.challengeAndVerify({
      factorId: enrolled.id,
      code: totp(enrolled.totp.secret),
    });
  }
  must(verified, "verify");
  const token: string = (await sb.auth.getSession()).data.session.access_token;
  return { id: created.user.id as string, sb, token };
}

async function api(token: string, path: string) {
  const res = await fetch(`${portal}/api/v1${path}`, {
    headers: { authorization: `Bearer ${token}`, "idempotency-key": randomUUID() },
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // no JSON body
  }
  return { status: res.status, json };
}

// Places around Gradiška (approximate), as in the shared route tests.
const office = { latitude: 45.1449, longitude: 17.2545 };
const near = { latitude: 45.15, longitude: 17.26 };
const laktasi = { latitude: 44.9083, longitude: 17.3017 };
const banjaLuka = { latitude: 44.7722, longitude: 17.191 };

const before = (await admin.from("tenant").select("settings").eq("id", tenantId).single()).data
  ?.settings?.officeLocation as { latitude: number; longitude: number } | undefined;
let boss: Awaited<ReturnType<typeof person>> | null = null;
let customerId: string | null = null;
const propertyIds: string[] = [];
const orderIds: string[] = [];

try {
  boss = await person("admin");
  const d = await person("dispatcher");
  const tech = await person("technician");

  // 1. The office location: admins only, validated, audited.
  const set = await boss.sb.rpc("set_office_location", {
    p_latitude: office.latitude,
    p_longitude: office.longitude,
  });
  const byDispatcher = await d.sb.rpc("set_office_location", {
    p_latitude: 45,
    p_longitude: 17,
  });
  const outOfRange = await boss.sb.rpc("set_office_location", {
    p_latitude: 95,
    p_longitude: 17,
  });
  const half = await boss.sb.rpc("set_office_location", { p_latitude: 45, p_longitude: null });
  check(
    "office location: an admin sets it; a dispatcher may not; out of range and half refused",
    !set.error &&
      byDispatcher.error?.code === "42501" &&
      outOfRange.error?.code === "22023" &&
      half.error?.code === "22023",
    `${set.error?.message ?? "ok"} / ${byDispatcher.error?.code} / ${outOfRange.error?.code} / ${half.error?.code}`,
  );
  const audit = await admin
    .from("audit_log")
    .select("new_values")
    .eq("object_type", "tenant")
    .eq("object_id", tenantId)
    .eq("actor_id", boss.id);
  check(
    "office location: the change is in audit_log, by the admin",
    (audit.data ?? []).some(
      (row: any) =>
        row.new_values?.officeLocation?.latitude === office.latitude &&
        row.new_values?.officeLocation?.longitude === office.longitude,
    ),
    `${audit.data?.length ?? 0} entries`,
  );
  const direct = await boss.sb
    .from("tenant")
    .update({ settings: { officeLocation: { latitude: 1, longitude: 1 } } })
    .eq("id", tenantId)
    .select("id");
  const still = (await admin.from("tenant").select("settings").eq("id", tenantId).single()).data
    ?.settings?.officeLocation;
  check(
    "office location: no direct write to the tenant's settings",
    (direct.error || (direct.data ?? []).length === 0) && still?.latitude === office.latitude,
    direct.error?.code ?? `${(direct.data ?? []).length} rows`,
  );

  // 2. The app's /me carries it.
  const me = await api(tech.token, "/me");
  const parsedMe = meSchema.safeParse(me.json);
  check(
    "GET /api/v1/me: the technician gets the office location",
    me.status === 200 &&
      parsedMe.success &&
      parsedMe.data.officeLocation?.latitude === office.latitude &&
      parsedMe.data.officeLocation?.longitude === office.longitude,
    `${me.status}`,
  );

  // 3. Today's orders with GPS, through the field API.
  const gradiska = (await d.sb.from("area").select("id").eq("name", "Gradiška").single()).data.id;
  customerId = must(
    await d.sb
      .from("customer")
      .insert({
        tenant_id: tenantId,
        name: `E2E Mapa ${tag}`,
        language: "de",
        status: "active",
      })
      .select("id")
      .single(),
    "customer",
  ).id;
  const newProperty = async (
    name: string,
    place: { latitude: number; longitude: number } | null,
  ) => {
    const id = must(
      await d.sb
        .from("property")
        .insert({
          tenant_id: tenantId,
          customer_id: customerId,
          name: `E2E Mapa ${name} ${tag}`,
          street: "Kozarska 7",
          postal_code: "78400",
          city: "Gradiška",
          area_id: gradiska,
          latitude: place?.latitude ?? null,
          longitude: place?.longitude ?? null,
          type: "house",
        })
        .select("id")
        .single(),
      "property",
    ).id as string;
    propertyIds.push(id);
    return id;
  };
  const today = localDate(new Date());
  const at = (time: string) => localToUtc(today, time, PROPERTY_TIME_ZONE);
  const newOrder = async (propertyId: string, from: string, to: string) => {
    const id = must(
      await d.sb
        .from("work_order")
        .insert({
          tenant_id: tenantId,
          property_id: propertyId,
          type: "visit",
          description: `E2E mapa ${tag}`,
          technician_id: tech.id,
          window_from: at(from),
          window_to: at(to),
        })
        .select("id")
        .single(),
      "order",
    ).id as string;
    orderIds.push(id);
    return id;
  };
  const far = await newOrder(await newProperty("Banja Luka", banjaLuka), "08:00", "10:00");
  const close = await newOrder(await newProperty("Blizu", near), "10:00", "12:00");
  const mid = await newOrder(await newProperty("Laktaši", laktasi), "10:00", "12:00");
  const unknown = await newOrder(await newProperty("Bez GPS", null), "10:00", "12:00");

  const list = await api(tech.token, `/work-orders?from=${today}&to=${today}`);
  const parsedList = fieldOrderListSchema.safeParse(list.json);
  const mine = parsedList.success
    ? parsedList.data.orders.filter((order) => orderIds.includes(order.id))
    : [];
  const farRow = mine.find((order) => order.id === far);
  check(
    "GET /api/v1/work-orders: today's orders with the properties' GPS (none where unknown)",
    list.status === 200 &&
      mine.length === 4 &&
      farRow?.property.latitude === banjaLuka.latitude &&
      farRow?.property.longitude === banjaLuka.longitude &&
      mine.find((order) => order.id === unknown)?.property.latitude === null,
    `${list.status}, ${mine.length} orders`,
  );

  // 4. The app's suggested order from what the API gave it.
  const route = todayRoute(mine, today, parsedMe.success ? parsedMe.data.officeLocation : null);
  check(
    "visit order: earlier window first, then the nearest next, the place without GPS last",
    JSON.stringify(route.map((stop) => stop.order.id)) ===
      JSON.stringify([far, mid, close, unknown]) &&
      route.map((stop) => stop.position).join() === "1,2,3,4",
    route.map((stop) => stop.order.property.name.replace(` ${tag}`, "")).join(" → "),
  );
  check(
    "visit order: distances from the office, then from the previous stop; none without GPS",
    Math.abs((route[0]?.distanceKm ?? 0) - distanceKm(office, banjaLuka)) < 1e-9 &&
      Math.abs((route[1]?.distanceKm ?? 0) - distanceKm(banjaLuka, laktasi)) < 1e-9 &&
      Math.abs((route[2]?.distanceKm ?? 0) - distanceKm(laktasi, near)) < 1e-9 &&
      route[3]?.distanceKm === null,
    route.map((stop) => (stop.distanceKm === null ? "–" : stop.distanceKm.toFixed(1))).join(", "),
  );
  const routeUrl = new URL(routeNavigationUrl(remainingStops(route)) ?? "https://invalid/");
  check(
    "Ruta dana: Google Maps through the open stops in order, from where the phone is",
    routeUrl.hostname === "www.google.com" &&
      !routeUrl.searchParams.has("origin") &&
      routeUrl.searchParams.get("waypoints") ===
        `${banjaLuka.latitude},${banjaLuka.longitude}|${laktasi.latitude},${laktasi.longitude}` &&
      routeUrl.searchParams.get("destination") === `${near.latitude},${near.longitude}`,
    routeUrl.search.length > 0 ? "link built" : "no link",
  );

  // 5. The map's style, as the app asks for it: no key, one tile, the credit it must show.
  const style = await fetch(mapStyleUrl, mapRequest);
  const styleJson: any = style.ok ? await style.json() : null;
  check(
    `Map: the style loads without a key (${new URL(mapStyleUrl).host})`,
    style.status === 200 && styleJson?.version === 8 && styleJson?.sources,
    `${style.status}`,
  );
  // One vector tile over Gradiška at zoom 12, through the style's TileJSON.
  const source: any = Object.values(styleJson?.sources ?? {}).find(
    (s: any) => s.type === "vector" && (s.url || s.tiles),
  );
  const tileJson: any = source?.url
    ? await (await fetch(source.url, mapRequest)).json()
    : (source ?? null);
  const z = 12;
  const x = Math.floor(((office.longitude + 180) / 360) * 2 ** z);
  const latRad = (office.latitude * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * 2 ** z,
  );
  const tileUrl = String(tileJson?.tiles?.[0] ?? "")
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
  const tile = tileUrl ? await fetch(tileUrl, mapRequest) : null;
  check(
    "Map: a vector tile over Gradiška loads",
    tile?.status === 200 && (await tile.arrayBuffer()).byteLength > 0,
    `${tile?.status ?? "no tile URL"}`,
  );
  // The credit: the app's visible links for OpenFreeMap, else the style's own (MapLibre shows it).
  const credits = mapAttribution(mapStyleUrl);
  const sourceCredit = String(tileJson?.attribution ?? source?.attribution ?? "");
  check(
    "Map: the attribution names OpenStreetMap (and OpenMapTiles for OpenFreeMap)",
    credits
      ? credits.some((c) => c.url === "https://www.openstreetmap.org/copyright") &&
          credits.some((c) => c.url === "https://www.openmaptiles.org/")
      : /openstreetmap/i.test(sourceCredit),
    credits ? "app's links" : "the style's attribution",
  );
} finally {
  // The development tenant's own office location is put back.
  if (boss) {
    const restored = await boss.sb.rpc("set_office_location", {
      p_latitude: before?.latitude ?? null,
      p_longitude: before?.longitude ?? null,
    });
    if (restored.error)
      console.log(`cleanup FAILED for the office location: ${restored.error.message}`);
  }
  if (orderIds.length) {
    const r = await admin.from("work_order").delete().in("id", orderIds);
    console.log(
      r.error
        ? `cleanup FAILED for work orders: ${r.error.message}`
        : `cleanup: ${orderIds.length} work orders deleted`,
    );
  }
  if (propertyIds.length) {
    const p = await admin.from("property").delete().in("id", propertyIds);
    if (p.error) console.log(`cleanup FAILED for properties: ${p.error.message}`);
  }
  if (customerId) {
    const c = await admin.from("customer").delete().eq("id", customerId);
    console.log(
      c.error
        ? `cleanup FAILED for the customer: ${c.error.message}`
        : "cleanup: test customer and properties deleted",
    );
  }
  if (users.length) {
    const k = await admin.from("api_idempotency").delete().in("user_id", users);
    if (k.error) console.log(`cleanup FAILED for idempotency keys: ${k.error.message}`);
  }
  for (const id of users) {
    const r = await admin.auth.admin.deleteUser(id);
    if (r.error) console.log(`cleanup FAILED for a test user: ${r.error.message}`);
  }
  console.log(`cleanup: ${users.length} test users deleted`);
  const left = await admin
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .like("email", `%${tag}%`);
  const leftProps = await admin
    .from("property")
    .select("id", { count: "exact", head: true })
    .like("name", `%${tag}%`);
  const now = (await admin.from("tenant").select("settings").eq("id", tenantId).single()).data
    ?.settings?.officeLocation;
  console.log(
    `residue: test profiles ${left.count}, test properties ${leftProps.count}, office location ${
      JSON.stringify(now ?? null) === JSON.stringify(before ?? null) ? "as before" : "CHANGED"
    }`,
  );
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
