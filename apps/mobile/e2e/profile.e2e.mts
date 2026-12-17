// End-to-end check of the technician profile (migration 0034, decided 2026-12-17) against the
// development project and a running portal, as temporary users in the development tenant: the
// app's profile service (save, the waiting change offline, flush) with the real API client,
// PATCH /api/v1/me with its Idempotency-Key, the database refusing every direct profile write,
// and the password change (current password, sign-out of other devices, the attempt limit).
// Cleanup removes the users it made (their attempts and keys go with them; audit rows stay:
// append-only). Prints no keys, secrets, tokens or passwords.
//
// Run from the repo root: pnpm e2e:profile (APP_ENV=development in .env.local; the portal at
// http://localhost:3000, or set E2E_PORTAL). See docs/runbook.md.
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows without generated types */
import { meSchema } from "@pcp/shared";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createApiClient } from "../lib/api/client";
import { createProfileService, type KeyValueStore } from "../lib/profile/service";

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
  const email = `profile-e2e-${role}-${users.length}-${tag}@example.com`;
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

async function raw(token: string, method: string, path: string, body?: unknown, key?: string) {
  const res = await fetch(`${portal}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": key ?? randomUUID(),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // no JSON body
  }
  return { status: res.status, json };
}

function memoryStore(): KeyValueStore & { size(): number } {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
    size: () => values.size,
  };
}

try {
  const password = randomBytes(18).toString("base64url");
  const tech = await person("technician", password);

  // 1. The app's profile service with the real API client.
  const store = memoryStore();
  const api = createApiClient({ baseUrl: portal, getAccessToken: async () => tech.token });
  const profile = createProfileService({ api, store, userId: tech.id, newKey: randomUUID });
  const saved = await profile.save({ fullName: `  Tehničar ${tag}  `, phone: "+387 65 123 456" });
  check(
    "save: name (trimmed) and phone saved, the profile comes back",
    saved.status === "saved" &&
      saved.me.fullName === `Tehničar ${tag}` &&
      saved.me.phone === "+387 65 123 456",
    saved.status,
  );
  const settings = await profile.save({ appLanguage: "de", pushEnabled: false });
  check(
    "save: app language and notifications",
    settings.status === "saved" &&
      settings.me.appLanguage === "de" &&
      settings.me.pushEnabled === false &&
      settings.me.fullName === `Tehničar ${tag}`,
  );
  const me = await raw(tech.token, "GET", "/me");
  const parsed = meSchema.safeParse(me.json);
  check(
    "GET /me shows the saved profile",
    me.status === 200 && parsed.success && parsed.data.appLanguage === "de",
  );
  const badPhone = await profile.save({ phone: "12" } as any);
  check(
    "save: an invalid phone is refused (the client schema or the server), nothing waits",
    badPhone.status === "refused" && store.size() === 0,
    badPhone.status === "refused" ? String(badPhone.reason) : badPhone.status,
  );
  const badPhoneServer = await raw(tech.token, "PATCH", "/me", { phone: "++12" });
  check(
    "PATCH /me: invalid phone is 400",
    badPhoneServer.status === 400,
    `${badPhoneServer.status} ${badPhoneServer.json?.reason ?? ""}`,
  );
  const extra = await raw(tech.token, "PATCH", "/me", { role: "admin" });
  check("PATCH /me: the role cannot be sent", extra.status === 400, String(extra.status));

  const audit = must(
    await admin
      .from("audit_log")
      .select("actor_id, old_values, new_values")
      .eq("object_type", "profiles")
      .eq("object_id", tech.id)
      .eq("action", "update"),
    "audit",
  );
  check(
    "audit: one row for name and phone by the technician, none for language and notifications",
    audit.length === 1 &&
      audit[0].actor_id === tech.id &&
      audit[0].new_values?.full_name === `Tehničar ${tag}` &&
      audit[0].new_values?.phone === "+387 65 123 456",
    `${audit.length} rows`,
  );

  // 2. Offline: the change waits, then goes with the next sync (flush).
  const offlineApi = createApiClient({
    baseUrl: portal,
    getAccessToken: async () => tech.token,
    fetch: async () => {
      throw new TypeError("Network request failed");
    },
  });
  const offline = createProfileService({
    api: offlineApi,
    store,
    userId: tech.id,
    newKey: randomUUID,
  });
  const queued = await offline.save({ appLanguage: null });
  const queuedToo = await offline.save({ pushEnabled: true });
  check(
    "offline: two changes wait as one",
    queued.status === "queued" && queuedToo.status === "queued" && store.size() === 1,
  );
  const flushed = await profile.flush();
  check(
    "flush: the waiting change goes when online",
    flushed?.appLanguage === null && flushed?.pushEnabled === true && store.size() === 0,
  );

  // 3. Idempotency-Key: the same key and body is answered from the store.
  const key = randomUUID();
  const first = await raw(tech.token, "PATCH", "/me", { phone: "065 222 333" }, key);
  const again = await raw(tech.token, "PATCH", "/me", { phone: "065 222 333" }, key);
  const other = await raw(tech.token, "PATCH", "/me", { phone: "065 222 444" }, key);
  check(
    "Idempotency-Key: a retry gets the same answer, another body with the key is refused",
    first.status === 200 &&
      again.status === 200 &&
      JSON.stringify(first.json) === JSON.stringify(again.json) &&
      other.status === 422,
    `${first.status} ${again.status} ${other.status}`,
  );

  // 4. The database refuses direct writes, whatever the app does.
  for (const [label, change] of [
    ["name", { full_name: "Direct" }],
    ["role", { role: "admin" }],
    ["tenant", { tenant_id: randomUUID() }],
    ["removal", { deleted_at: new Date().toISOString() }],
  ] as const) {
    const r = await tech.sb.from("profiles").update(change).eq("id", tech.id);
    check(`direct update of the own ${label} is refused`, r.error !== null, r.error?.code ?? "");
  }
  const rpcRole = await tech.sb.rpc("update_my_profile", { p_changes: { role: "admin" } });
  check("update_my_profile refuses the role", rpcRole.error !== null, rpcRole.error?.message ?? "");
  const attempts = await tech.sb.from("password_change_attempt").select("id");
  check(
    "the technician cannot read password attempts",
    attempts.error !== null || attempts.data?.length === 0,
  );
  const record = await tech.sb.rpc("record_password_change", {
    p_user: tech.id,
    p_succeeded: true,
  });
  check("the technician cannot record password attempts", record.error !== null);

  // 5. Password change: a second device first, to see it signed out.
  const other_device = createClient(url, anon, opts);
  must(
    await other_device.auth.signInWithPassword({ email: tech.email, password }),
    "second device",
  );
  const newPassword = randomBytes(18).toString("base64url");
  const wrong = await raw(tech.token, "POST", "/me/password", {
    currentPassword: "wrong-password-123",
    newPassword,
  });
  check(
    "password: a wrong current password is refused",
    wrong.status === 400 && wrong.json?.reason === "current_password_wrong",
    `${wrong.status} ${wrong.json?.reason ?? ""}`,
  );
  const short = await raw(tech.token, "POST", "/me/password", {
    currentPassword: password,
    newPassword: "short",
  });
  check("password: a short new password is refused", short.status === 400, String(short.status));
  const changed = await profile.changePassword(password, newPassword);
  check("password: changed through the app's service", changed.status === "changed");
  const otherRefresh = await other_device.auth.refreshSession();
  check("password: the other device is signed out", otherRefresh.error !== null);
  const ownRefresh = await tech.sb.auth.refreshSession();
  check(
    "password: this device stays signed in",
    ownRefresh.error === null,
    ownRefresh.error ? `${ownRefresh.error.code ?? ""} ${ownRefresh.error.message}` : "",
  );
  const oldLogin = await createClient(url, anon, opts).auth.signInWithPassword({
    email: tech.email,
    password,
  });
  const newLogin = await createClient(url, anon, opts).auth.signInWithPassword({
    email: tech.email,
    password: newPassword,
  });
  check(
    "password: the old one no longer works, the new one does",
    oldLogin.error !== null && newLogin.error === null,
  );
  const changeAudit = must(
    await admin
      .from("audit_log")
      .select("actor_id, new_values")
      .eq("object_type", "profiles")
      .eq("object_id", tech.id)
      .eq("action", "update"),
    "password audit",
  );
  check(
    "password: the change is audited by the technician, without the password",
    changeAudit.some(
      (row: any) => row.actor_id === tech.id && row.new_values?.password_changed === true,
    ) && !JSON.stringify(changeAudit).includes(newPassword),
  );

  // 6. The attempt limit: 5 failed attempts in 15 minutes (one above), then 429.
  const token = ownRefresh.data.session?.access_token ?? tech.token;
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await raw(token, "POST", "/me/password", {
      currentPassword: `wrong-password-${i}-xyz`,
      newPassword: randomBytes(18).toString("base64url"),
    });
    statuses.push(r.status);
  }
  const limited = await raw(token, "POST", "/me/password", {
    currentPassword: newPassword,
    newPassword: randomBytes(18).toString("base64url"),
  });
  check(
    "password: after 5 failures even the right password waits (429 too_many_attempts)",
    statuses.slice(0, 4).every((s) => s === 400) &&
      statuses[4] === 429 &&
      limited.status === 429 &&
      limited.json?.reason === "too_many_attempts",
    `${statuses.join(",")} then ${limited.status}`,
  );
} finally {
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
  const attemptsLeft = await admin
    .from("password_change_attempt")
    .select("id", { count: "exact", head: true })
    .in("user_id", users);
  console.log(`residue: test profiles ${left.count}, password attempts ${attemptsLeft.count}`);
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
