// End-to-end check of push notifications (migration 0035, decided 2026-12-17) against the
// development project, a running portal and the deployed Edge Function push-send, as temporary
// users in the development tenant: the app's registration (installation id and secret) with the
// real API client, the outbox written by the work order trigger and merged for 20 seconds,
// pg_cron's sender through pg_net and Expo, the device removed with its secret, and what users
// may not touch. With a fake Expo token Expo answers DeviceNotRegistered: the sender removes the
// device and the message is skipped. With E2E_PUSH_TOKEN (the token of a development build,
// printed by the app in development) the message really arrives on that phone. Cleans up after
// itself. Prints no keys, secrets or tokens.
//
// Run from the repo root: pnpm e2e:push (APP_ENV=development in .env.local; migration 0035
// applied and pnpm jobs:setup run on this branch; the portal at http://localhost:3000, or set
// E2E_PORTAL). See docs/runbook.md, "Push notifications".
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows without generated types */
import { createClient } from "@supabase/supabase-js";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createApiClient } from "../lib/api/client";
import type { KeyValueStore } from "../lib/profile/service";
import { createPushRegistration } from "../lib/push/registration";
import { base64Url } from "../lib/push/secret";

process.loadEnvFile(fileURLToPath(new URL("../../../.env.local", import.meta.url)));
if (process.env.APP_ENV !== "development") throw new Error("development only");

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

/** A signed-in user with two-factor login (aal2), as the field app has it. */
async function person(role: string, password: string) {
  const email = `push-e2e-${role}-${users.length}-${tag}@example.com`;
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
  return { id: created.user.id as string, email, sb, token };
}

function memoryStore(): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(what: () => Promise<T>, done: (value: T) => boolean, seconds: number) {
  const until = Date.now() + seconds * 1000;
  let value = await what();
  while (!done(value) && Date.now() < until) {
    await sleep(3000);
    value = await what();
  }
  return value;
}

const realToken = process.env.E2E_PUSH_TOKEN?.trim() || null;
let customerId: string | null = null;
let propertyId: string | null = null;
const orderIds: string[] = [];

try {
  const password = randomBytes(18).toString("base64url");
  const d = await person("dispatcher", password);
  const tech = await person("technician", password);

  // 1. The app registers the phone for the technician.
  const store = memoryStore();
  const api = createApiClient({ baseUrl: portal, getAccessToken: async () => tech.token });
  const token = realToken ?? `ExponentPushToken[e2e-${tag}-${randomBytes(6).toString("hex")}]`;
  const removals: number[] = [];
  const registration = () =>
    createPushRegistration({
      api,
      store,
      userId: tech.id,
      platform: "android",
      getToken: async () => token,
      removeDevice: async ({ id, secret }) => {
        const res = await fetch(`${portal}/api/v1/push-devices/${id}`, {
          method: "DELETE",
          headers: { "x-device-secret": secret },
        });
        removals.push(res.status);
        return res.status === 204 ? "done" : "retry";
      },
      newId: randomUUID,
      newSecret: () => base64Url(new Uint8Array(randomBytes(32))),
    });
  const registered = await registration().register();
  const installation = JSON.parse(store.values.get("push-installation")!);
  const devices = async () =>
    must(await admin.from("push_device").select("*").eq("user_id", tech.id), "devices") as any[];
  const [device] = await devices();
  check(
    "register: the phone is the technician's, only the secret's SHA-256 is stored",
    registered === "registered" &&
      device?.installation_id === installation.id &&
      device?.secret_hash === createHash("sha256").update(installation.secret).digest("hex") &&
      !JSON.stringify(device).includes(installation.secret),
  );

  // 2. What users may not touch.
  const read = await tech.sb.from("push_device").select("id");
  const claim = await tech.sb.rpc("push_claim", { p_limit: 10 });
  const anonymous = await createClient(url, anon, opts).rpc("register_push_device", {
    p_installation: "x",
    p_token: token,
    p_platform: "android",
    p_secret_hash: "a".repeat(64),
  });
  check(
    "the technician reads no devices and cannot claim messages; anonymous cannot register",
    read.error !== null && claim.error !== null && anonymous.error !== null,
  );

  // 3. An order scheduled for the technician writes "assigned"; a new window within 20 s merges.
  const gradiska = (await d.sb.from("area").select("id").eq("name", "Gradiška").single()).data?.id;
  customerId = must(
    await d.sb
      .from("customer")
      .insert({ tenant_id: tenantId, name: `E2E Push ${tag}`, language: "de", status: "active" })
      .select("id")
      .single(),
    "customer",
  ).id;
  propertyId = must(
    await d.sb
      .from("property")
      .insert({
        tenant_id: tenantId,
        customer_id: customerId,
        name: `E2E Kuća Push ${tag}`,
        street: "Kozarska 7",
        postal_code: "78400",
        city: "Gradiška",
        area_id: gradiska,
        latitude: 45.1449,
        longitude: 17.2539,
        type: "house",
      })
      .select("id")
      .single(),
    "property",
  ).id;
  const start = new Date(Date.now() + 86_400_000);
  const order = must(
    await d.sb
      .from("work_order")
      .insert({
        tenant_id: tenantId,
        property_id: propertyId,
        type: "intervention",
        description: `E2E ${tag}`,
        technician_id: tech.id,
        window_from: start.toISOString(),
        window_to: new Date(start.getTime() + 3_600_000).toISOString(),
      })
      .select("id")
      .single(),
    "order",
  ).id as string;
  orderIds.push(order);
  const messages = async () =>
    must(
      await admin
        .from("push_message")
        .select("id, kind, status, attempts, last_error, window_from, due_at, created_at")
        .eq("work_order_id", order)
        .order("created_at"),
      "messages",
    ) as any[];
  const later = new Date(start.getTime() + 7_200_000);
  must(
    await d.sb
      .from("work_order")
      .update({
        window_from: later.toISOString(),
        window_to: new Date(later.getTime() + 3_600_000).toISOString(),
      })
      .eq("id", order),
    "reschedule",
  );
  const [waiting] = await messages();
  check(
    "outbox: one 'assigned' with the new window, waiting about 20 seconds",
    waiting?.kind === "assigned" &&
      waiting?.status === "pending" &&
      new Date(waiting.window_from).getTime() === later.getTime() &&
      new Date(waiting.due_at).getTime() - Date.now() <= 21_000,
    `${waiting?.kind} ${waiting?.status}`,
  );

  // 4. pg_cron's sender (every 30 s, pg_net, push-send, Expo).
  const first = await waitFor(
    messages,
    (rows) => rows[0]?.attempts >= 1 && rows[0]?.status !== "sending",
    150,
  );
  if (realToken) {
    const tickets = must(
      await admin.from("push_ticket").select("ticket_id").eq("message_id", first[0]?.id),
      "tickets",
    );
    check(
      "sender: sent to the real phone, Expo's ticket kept (look at the phone: 'Novi nalog')",
      first[0]?.status === "sent" && tickets.length === 1,
      `${first[0]?.status} ${first[0]?.last_error ?? ""}`,
    );
  } else {
    const left = await devices();
    check(
      "sender: Expo does not know the fake token (DeviceNotRegistered): the device is removed",
      first[0]?.attempts >= 1 && left.length === 0,
      `${first[0]?.status} attempts ${first[0]?.attempts} ${first[0]?.last_error ?? ""}, devices ${left.length}`,
    );
    const skipped = await waitFor(messages, (rows) => rows[0]?.status === "skipped", 180);
    check(
      "sender: with no device left, the retry skips the message",
      skipped[0]?.status === "skipped",
      `${skipped[0]?.status} ${skipped[0]?.last_error ?? ""}`,
    );
  }

  // 5. Cancelled: the technician is told.
  must(
    await d.sb
      .from("work_order")
      .update({ status: "cancelled", cancel_reason: "E2E" })
      .eq("id", order),
    "cancel",
  );
  const afterCancel = await messages();
  check(
    "outbox: cancelling the order writes 'cancelled'",
    afterCancel.at(-1)?.kind === "cancelled",
    afterCancel.map((m) => `${m.kind}/${m.status}`).join(" "),
  );

  // 6. Removal with the device's secret, without a session.
  await registration().register({ force: true });
  const before = (await devices()).length;
  const wrong = await fetch(
    `${portal}/api/v1/push-devices/${JSON.parse(store.values.get("push-installation")!).id}`,
    {
      method: "DELETE",
      headers: { "x-device-secret": base64Url(new Uint8Array(randomBytes(32))) },
    },
  );
  const kept = (await devices()).length;
  await registration().unregister();
  const gone = (await devices()).length;
  const renewed = JSON.parse(store.values.get("push-installation")!);
  check(
    "removal: a wrong secret removes nothing (204 all the same); sign-out removes the phone",
    before === 1 && wrong.status === 204 && kept === 1 && gone === 0 && removals.at(-1) === 204,
    `${before} ${wrong.status} ${kept} ${gone}`,
  );
  check(
    "sign-out: the installation is renewed for the next user",
    renewed.id !== installation.id && renewed.secret !== installation.secret,
  );
} finally {
  if (orderIds.length) {
    const r = await admin.from("work_order").delete().in("id", orderIds);
    if (r.error) console.log(`cleanup FAILED for orders: ${r.error.message}`);
  }
  if (propertyId) {
    const r = await admin.from("property").delete().eq("id", propertyId);
    if (r.error) console.log(`cleanup FAILED for the property: ${r.error.message}`);
  }
  if (customerId) {
    const r = await admin.from("customer").delete().eq("id", customerId);
    if (r.error) console.log(`cleanup FAILED for the customer: ${r.error.message}`);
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
  const devicesLeft = await admin
    .from("push_device")
    .select("id", { count: "exact", head: true })
    .in("user_id", users);
  console.log(`residue: test profiles ${left.count}, push devices ${devicesLeft.count}`);
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
