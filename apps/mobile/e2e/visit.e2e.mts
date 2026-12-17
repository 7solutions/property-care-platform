// End-to-end check of the field app visit (PR 2), the sync server (PR 3a), the app's order
// sync, photo removal, blocking and discard (PR 3b), and the office phone, the last visits and
// the urgent finding alert with the technician's call (PR 4) against the development project and a
// running portal, as temporary users in the development tenant. The visit runs through the app's own code (local store on node:sqlite, command executor, queue,
// service) with the real API client; only the phone's file upload is replaced by fetch. Cleanup
// removes every row and Storage object it made (audit rows stay: append-only). Prints no keys,
// secrets or tokens.
//
// Run from the repo root: pnpm e2e:field-visit (APP_ENV=development in .env.local; the portal at
// http://localhost:3000, or set E2E_PORTAL). See docs/runbook.md.
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows without generated types */
import { fieldHistorySchema, fieldOrderDetailSchema, meSchema, meterWarning } from "@pcp/shared";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, createApiClient } from "../lib/api/client";
import { createHistoryCache, refreshHistories } from "../lib/offline/history";
import { createOrderCache } from "../lib/offline/orders";
import { syncOrders, type SyncOrdersResult } from "../lib/offline/sync";
import { createCommandExecutor, LocalFileError } from "../lib/visit/executor";
import { createVisitService } from "../lib/visit/service";
import type { SqlDb } from "../lib/visit/sql";
import { createVisitStore } from "../lib/visit/store";
import { createTestLocalDb } from "../lib/visit/test-db";
import { missingLines, serverMissingLines } from "../lib/visit/view";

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
const password = randomBytes(18).toString("base64url");
const tag = randomBytes(4).toString("hex");
const users: string[] = [];
let customerId: string | null = null;
let propertyId: string | null = null;
let otherPropertyId: string | null = null;
const orderIds: string[] = [];
const templateIds: string[] = [];
const files = mkdtempSync(join(tmpdir(), "visit-e2e-"));

async function person(role: string) {
  const email = `visit-e2e-${role}-${users.length}-${tag}@example.com`;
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

// A real (tiny) JPEG, standing in for the resized camera photo in the app's storage.
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);
const photoFile = (id: string) => {
  const path = join(files, `${id}.jpg`);
  writeFileSync(path, jpeg);
  return path;
};
// The phone's File.upload: PUT the file's bytes to the signed URL.
const upload = async (fileUri: string, signedUrl: string) => {
  let body: Buffer;
  try {
    body = readFileSync(fileUri);
  } catch {
    throw new LocalFileError("The photo file is missing on this phone");
  }
  const res = await fetch(signedUrl, {
    method: "PUT",
    body,
    headers: { "content-type": "image/jpeg", "x-upsert": "false" },
  });
  return { status: res.status };
};

function phone(token: string, userId: string, db: SqlDb, offline = false) {
  const noNetwork = async () => {
    throw new TypeError("Network request failed");
  };
  const api = createApiClient({
    baseUrl: portal,
    getAccessToken: async () => token,
    timeoutMs: 60_000,
    ...(offline ? { fetch: noNetwork } : {}),
  });
  const store = createVisitStore(db, userId);
  const deleted: string[] = [];
  const service = createVisitService({
    store,
    execute: createCommandExecutor({ api, upload }),
    deleteFile: async (uri: string) => {
      deleted.push(uri);
      rmSync(uri, { force: true });
    },
    newId: randomUUID,
    now: () => new Date(),
  });
  return { api, store, service, deleted };
}
async function raw(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${portal}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": randomUUID(),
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

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const db = await createTestLocalDb();

try {
  const d = await person("dispatcher");
  const tech = await person("technician");
  const tech2 = await person("technician");

  const gradiska = (await d.sb.from("area").select("id").eq("name", "Gradiška").single()).data.id;
  customerId = must(
    await d.sb
      .from("customer")
      .insert({
        tenant_id: tenantId,
        name: `E2E Izvještaji posjeta ${tag}`,
        language: "de",
        status: "active",
      })
      .select("id")
      .single(),
    "customer",
  ).id;
  const newProperty = async (name: string) =>
    must(
      await d.sb
        .from("property")
        .insert({
          tenant_id: tenantId,
          customer_id: customerId,
          name,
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
    ).id as string;
  propertyId = await newProperty(`E2E Kuća Izvještaj ${tag}`);
  otherPropertyId = await newProperty(`E2E Kuća Izvještaj druga ${tag}`);
  const rooms = must(
    await d.sb
      .from("room")
      .insert([
        { tenant_id: tenantId, property_id: propertyId, name: "Kuhinja", sort_order: 1 },
        { tenant_id: tenantId, property_id: propertyId, name: "Kupatilo", sort_order: 2 },
      ])
      .select("id, name"),
    "rooms",
  );
  const kitchen = rooms.find((r: any) => r.name === "Kuhinja").id;
  const bath = rooms.find((r: any) => r.name === "Kupatilo").id;
  const foreignRoom = must(
    await d.sb
      .from("room")
      .insert({
        tenant_id: tenantId,
        property_id: otherPropertyId,
        name: "Tuđa soba",
        sort_order: 1,
      })
      .select("id")
      .single(),
    "foreign room",
  ).id;
  const meter = must(
    await d.sb
      .from("meter")
      .insert({
        tenant_id: tenantId,
        property_id: propertyId,
        meter_type: "electricity",
        label: "Glavno brojilo",
        unit: "kWh",
      })
      .select("id")
      .single(),
    "meter",
  ).id;

  // The checklist is copied from a template; a temporary one of type "intervention" (dev has no
  // active intervention template) keeps the tenant's real templates untouched.
  const order = async (items: unknown[], technician = tech.id) => {
    let template: string | null = null;
    if (items.length) {
      template = must(
        await admin
          .from("checklist_template")
          .insert({
            tenant_id: tenantId,
            name: `E2E Izvještaj ${tag} ${templateIds.length}`,
            work_order_type: "intervention",
            items,
          })
          .select("id")
          .single(),
        "template",
      ).id;
      templateIds.push(template!);
    }
    const row = must(
      await d.sb
        .from("work_order")
        .insert({
          tenant_id: tenantId,
          property_id: propertyId,
          type: items.length ? "intervention" : "visit",
          checklist_template_id: template,
          description: `E2E ${tag}`,
          technician_id: technician,
          window_from: new Date().toISOString(),
          window_to: new Date(Date.now() + 3_600_000).toISOString(),
        })
        .select("id")
        .single(),
      "order",
    );
    // One active template per type: retire it so the next one can be created.
    if (template)
      must(
        await admin.from("checklist_template").update({ active: false }).eq("id", template),
        "retire template",
      );
    orderIds.push(row.id);
    return row.id as string;
  };

  // A photo uploaded and confirmed straight through the API (not linked to an answer).
  const meterPhotoFor = async (orderId: string) => {
    const id = randomUUID();
    const ticket = await raw(tech.token, "POST", "/uploads", { workOrderId: orderId, photoId: id });
    if (ticket.json?.signedUrl) await upload(photoFile(id), ticket.json.signedUrl);
    const confirmed = await raw(tech.token, "POST", `/work-orders/${orderId}/photos`, {
      photoId: id,
      itemId: null,
      roomId: null,
      takenAt: null,
      latitude: null,
      longitude: null,
    });
    if (confirmed.status !== 200) throw new Error(`meter photo: ${confirmed.status}`);
    return id;
  };

  // --- Two earlier visits give the meter its history (60 and 30 days ago) --------------------
  for (const [value, days] of [
    [1000, 60],
    [1100, 30],
  ] as const) {
    const id = await order([]);
    const reading = {
      id: randomUUID(),
      meterId: meter,
      value,
      photoId: null as string | null,
      readAt: daysAgo(days),
    };
    const s = await raw(tech.token, "POST", `/work-orders/${id}/start`, {
      latitude: null,
      longitude: null,
    });
    await raw(tech.token, "PUT", `/work-orders/${id}/meter-readings`, { readings: [reading] });
    if (value === 1000) {
      // FA-26: a reading without its meter photo keeps the report from being sent.
      const refused = await raw(tech.token, "POST", `/work-orders/${id}/submit`, {
        timeSpentMinutes: 5,
      });
      check(
        "submit with a reading but no meter photo: 422 with the reading listed",
        refused.status === 422 &&
          refused.json?.details?.missingMeterPhotos?.[0]?.readingId === reading.id &&
          refused.json.details.missingMeterPhotos[0].meterId === meter,
        `${refused.status} ${JSON.stringify(refused.json)?.slice(0, 200)}`,
      );
    }
    reading.photoId = await meterPhotoFor(id);
    const r = await raw(tech.token, "PUT", `/work-orders/${id}/meter-readings`, {
      readings: [reading],
    });
    const sub = await raw(tech.token, "POST", `/work-orders/${id}/submit`, { timeSpentMinutes: 5 });
    check(
      `setup: earlier visit with reading ${value} and its photo completed`,
      s.status === 200 && r.status === 200 && sub.status === 200,
      `${s.status} ${r.status} ${sub.status} ${JSON.stringify(sub.json)?.slice(0, 120)}`,
    );
    // The app sends the same submit again when it lost the answer: the state, never "not found",
    // also when the tenant publishes clean reports at once (AP-45, migration 0030).
    const again = await raw(tech.token, "POST", `/work-orders/${id}/submit`, {
      timeSpentMinutes: 5,
    });
    check(
      `setup: the same submit again answers with the state (${again.json?.workOrder?.status})`,
      again.status === 200 && ["completed", "reviewed"].includes(again.json?.workOrder?.status),
      `${again.status} ${JSON.stringify(again.json)?.slice(0, 120)}`,
    );
  }

  // --- The visit -------------------------------------------------------------------------------
  const windows = randomUUID();
  const damp = randomUUID();
  const visitOrder = await order([
    { id: windows, text: "Provjeriti prozore", photoRequired: true, perRoom: false },
    { id: damp, text: "Vlaga", photoRequired: false, perRoom: true },
  ]);
  const { api, service, store, deleted } = phone(tech.token, tech.id, db);

  const detail = await api.get(`/api/v1/work-orders/${visitOrder}`, fieldOrderDetailSchema);
  const history = detail.meters[0]?.history ?? [];
  check(
    "detail: the meter's last two readings, newest first",
    history.length === 2 && history[0].value === 1100 && history[1].value === 1000,
    JSON.stringify(history),
  );

  // FA-11: start with the position.
  await service.start(visitOrder, { latitude: 45.1451, longitude: 17.2541 });
  await service.saveOrderSnapshot(visitOrder, detail);
  await service.idle();
  const started = must(
    await admin
      .from("work_order")
      .select("status, started_at, start_latitude, start_longitude")
      .eq("id", visitOrder)
      .single(),
    "started",
  );
  check(
    "start: in progress with the start position",
    started.status === "in_progress" &&
      Number(started.start_latitude) === 45.1451 &&
      Number(started.start_longitude) === 17.2541,
    JSON.stringify(started),
  );

  // Answers: general OK, kitchen issue (note, high, resolved on site no), bathroom not possible.
  await service.answer(visitOrder, {
    itemId: windows,
    roomId: null,
    result: "ok",
    note: null,
    urgency: null,
    resolvedOnSite: false,
  });
  await service.answer(visitOrder, {
    itemId: damp,
    roomId: kitchen,
    result: "issue",
    note: "Vlaga ispod sudopera",
    urgency: "high",
    resolvedOnSite: false,
  });
  await service.answer(visitOrder, {
    itemId: damp,
    roomId: bath,
    result: "not_possible",
    note: "Zaključano",
    urgency: null,
    resolvedOnSite: false,
  });
  await service.idle();
  const answers = must(
    await admin
      .from("checklist_answer")
      .select("id, item_id, room_id, result, note, urgency")
      .eq("work_order_id", visitOrder),
    "answers",
  );
  check(
    "answers: three saved on the server, issue with note and urgency",
    answers.length === 3 &&
      answers.some(
        (a: any) =>
          a.room_id === kitchen &&
          a.result === "issue" &&
          a.urgency === "high" &&
          a.note === "Vlaga ispod sudopera",
      ),
    JSON.stringify(answers.map((a: any) => [a.result, a.urgency])),
  );

  // Submit without the required photo: refused with the list, kept on the phone.
  check(
    "app: the photo is missing before sending",
    JSON.stringify(missingLines(detail, await service.get(visitOrder))) ===
      JSON.stringify([{ kind: "photo", text: "Provjeriti prozore", roomName: null }]),
  );
  await service.submit(visitOrder, 45);
  await service.idle();
  const refusal = await service.lastSubmitError(visitOrder);
  const listed = serverMissingLines(detail, refusal);
  check(
    "submit without the required photo: 422 with what is missing",
    refusal?.status === 422 &&
      listed?.length === 1 &&
      listed[0].kind === "photo" &&
      listed[0].text === "Provjeriti prozore",
    JSON.stringify(refusal)?.slice(0, 240),
  );
  check(
    "…the visit stays on the phone and in progress",
    (await service.get(visitOrder)) !== null &&
      must(await admin.from("work_order").select("status").eq("id", visitOrder).single(), "status")
        .status === "in_progress",
  );

  // Photo for the general item, with position; meter photo and a reading lower than before.
  const photoId = randomUUID();
  await service.addPhoto(visitOrder, {
    id: photoId,
    itemId: windows,
    roomId: null,
    meterId: null,
    fileUri: photoFile(photoId),
    takenAt: daysAgo(0),
    latitude: 45.14512,
    longitude: 17.25413,
  });
  const meterPhoto = randomUUID();
  await service.addPhoto(visitOrder, {
    id: meterPhoto,
    itemId: null,
    roomId: null,
    meterId: meter,
    fileUri: photoFile(meterPhoto),
    takenAt: daysAgo(0),
    latitude: null,
    longitude: null,
  });
  const warning = await service.saveReading(visitOrder, detail.meters[0], 1050, meterPhoto);
  await service.idle();
  check(
    "reading: lower than before is flagged on the phone at once",
    warning === "decreased" && meterWarning(1050, daysAgo(0), history) === "decreased",
  );
  const photo = must(
    await admin
      .from("photo")
      .select("answer_id, room_id, latitude, longitude, storage_path, taken_at")
      .eq("id", photoId)
      .single(),
    "photo",
  );
  const windowsAnswer = answers.find((a: any) => a.item_id === windows);
  check(
    "photo: uploaded, linked to the item's answer, with its position",
    photo.answer_id === windowsAnswer.id &&
      photo.room_id === null &&
      Number(photo.latitude) === 45.14512 &&
      Number(photo.longitude) === 17.25413,
    JSON.stringify(photo),
  );
  const reading = must(
    await admin
      .from("meter_reading")
      .select("value, warning, photo_id")
      .eq("work_order_id", visitOrder)
      .single(),
    "reading",
  );
  check(
    "reading: the server flags the same warning, with the meter photo",
    Number(reading.value) === 1050 &&
      reading.warning === "decreased" &&
      reading.photo_id === meterPhoto,
    JSON.stringify(reading),
  );

  // Foreign item and foreign room are refused by the server.
  const ticket = async () => {
    const id = randomUUID();
    const t = await raw(tech.token, "POST", "/uploads", { workOrderId: visitOrder, photoId: id });
    if (t.json?.signedUrl) await upload(photoFile(id), t.json.signedUrl);
    return id;
  };
  const foreignItem = await raw(tech.token, "POST", `/work-orders/${visitOrder}/photos`, {
    photoId: await ticket(),
    itemId: randomUUID(),
    roomId: null,
    takenAt: null,
    latitude: null,
    longitude: null,
  });
  check(
    "photo for an item not on the order's checklist: 400",
    foreignItem.status === 400 &&
      /not on this work order/.test(
        foreignItem.json?.error?.message ?? JSON.stringify(foreignItem.json),
      ),
    `${foreignItem.status} ${JSON.stringify(foreignItem.json)?.slice(0, 160)}`,
  );
  const foreignRoomRes = await raw(tech.token, "POST", `/work-orders/${visitOrder}/photos`, {
    photoId: await ticket(),
    itemId: damp,
    roomId: foreignRoom,
    takenAt: null,
    latitude: null,
    longitude: null,
  });
  check(
    "photo for a room of another property: 400",
    foreignRoomRes.status === 400 &&
      /room is not part of this property/.test(JSON.stringify(foreignRoomRes.json)),
    `${foreignRoomRes.status} ${JSON.stringify(foreignRoomRes.json)?.slice(0, 160)}`,
  );
  const badPosition = await raw(tech.token, "POST", `/work-orders/${visitOrder}/photos`, {
    photoId: await ticket(),
    itemId: null,
    roomId: null,
    takenAt: null,
    latitude: 95,
    longitude: 17,
  });
  check(
    "photo with an impossible position: 400",
    badPosition.status === 400,
    `${badPosition.status}`,
  );
  const otherTech = await raw(tech2.token, "POST", `/work-orders/${visitOrder}/photos`, {
    photoId: randomUUID(),
    itemId: windows,
    roomId: null,
    takenAt: null,
    latitude: null,
    longitude: null,
  });
  check(
    "another technician cannot add photos (404)",
    otherTech.status === 404,
    `${otherTech.status}`,
  );

  // Idempotency: the same command again changes nothing.
  const firstAnswer = (await store.commandsOf(visitOrder)).find((c: any) => c.type === "answer");
  const replay = await raw(tech.token, "GET", `/work-orders/${visitOrder}/report`);
  await createCommandExecutor({ api, upload })(firstAnswer);
  const after = must(
    await admin.from("checklist_answer").select("id").eq("work_order_id", visitOrder),
    "answers again",
  );
  check(
    "a command sent twice (same id) does not duplicate",
    replay.status === 200 && after.length === 3,
  );

  // Complete submit.
  check(
    "app: nothing missing now",
    missingLines(detail, await service.get(visitOrder)).length === 0,
  );
  await service.submit(visitOrder, 45);
  await service.idle();
  const done = must(
    await admin
      .from("work_order")
      .select("status, time_spent_minutes")
      .eq("id", visitOrder)
      .single(),
    "done",
  );
  check(
    "submit: completed with the time spent",
    done.status === "completed" && done.time_spent_minutes === 45,
    JSON.stringify(done),
  );
  const finding = must(
    await admin
      .from("checklist_answer")
      .select("finding_work_order_id")
      .eq("work_order_id", visitOrder)
      .eq("room_id", kitchen)
      .single(),
    "finding",
  );
  if (finding.finding_work_order_id) orderIds.push(finding.finding_work_order_id);
  const findingOrder = finding.finding_work_order_id
    ? must(
        await admin
          .from("work_order")
          .select("status, type, priority")
          .eq("id", finding.finding_work_order_id)
          .single(),
        "finding order",
      )
    : null;
  check(
    "submit: the issue became a draft intervention (finding)",
    findingOrder?.status === "draft" && findingOrder.type === "intervention",
    JSON.stringify(findingOrder),
  );
  check(
    "after the accepted submit: draft and photo files removed from the phone",
    (await service.get(visitOrder)) === null &&
      deleted.length === 2 &&
      (await service.unsent(visitOrder)).failed === 0,
    `${deleted.length}`,
  );

  // --- Reassigned while the phone was offline: the queue stops for that order, data stays ----
  const roof = randomUUID();
  const moved = await order([
    { id: roof, text: "Provjeriti krov", photoRequired: false, perRoom: false },
  ]);
  const offlinePhone = phone(tech.token, tech.id, db, true);
  await offlinePhone.service.start(moved, { latitude: 45.1451, longitude: 17.2541 });
  await offlinePhone.service.answer(moved, {
    itemId: roof,
    roomId: null,
    result: "ok",
    note: null,
    urgency: null,
    resolvedOnSite: false,
  });
  await offlinePhone.service.idle();
  const queued = await offlinePhone.service.unsent(moved);
  check(
    "offline: start and answer wait on the phone",
    queued.pending === 2 && offlinePhone.service.lastOutcome().stopped !== null,
    JSON.stringify(queued),
  );
  must(
    await d.sb.from("work_order").update({ technician_id: tech2.id }).eq("id", moved),
    "reassign",
  );
  await service.sync();
  await service.idle();
  const movedDraft = await service.get(moved);
  const movedUnsent = await service.unsent(moved);
  check(
    "reassigned: the order is blocked on the phone, the answer is kept",
    movedDraft?.blocked === "unassigned" &&
      movedDraft.answers.length === 1 &&
      movedUnsent.pending + movedUnsent.failed > 0,
    JSON.stringify({ blocked: movedDraft?.blocked, unsent: movedUnsent }),
  );
  await service.retry(moved);
  await service.idle();
  check(
    "reassigned: 'try again' stays blocked, nothing deleted",
    (await service.get(moved))?.blocked === "unassigned" &&
      (await service.get(moved))?.answers.length === 1,
  );
  check(
    "reassigned: nothing reached the server",
    must(
      await admin.from("checklist_answer").select("id").eq("work_order_id", moved),
      "moved answers",
    ).length === 0,
  );

  // --- Another technician on the same phone sees and sends nothing of this one --------------
  const other = phone(tech2.token, tech2.id, db);
  check(
    "another technician on the same phone: no drafts, nothing to send",
    (await other.service.get(moved)) === null &&
      (await other.service.unsent()).pending === 0 &&
      (await other.service.unsent()).failed === 0,
  );
  check(
    "the first technician's unsent data stays (blocks sign-out)",
    (await service.unsent()).pending + (await service.unsent()).failed > 0,
  );
  // ===== Field app PR 3a: sync on the server ===================================================
  // Every write through the single endpoint or the batch, the Idempotency-Key store, removing a
  // photo, rejection reasons, and GET /sync.
  const call = async (
    token: string,
    method: string,
    path: string,
    body?: unknown,
    key: string | null = null,
  ) => {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    };
    if (key) headers["idempotency-key"] = key;
    const res = await fetch(`${portal}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      // no JSON body
    }
    return { status: res.status, json };
  };
  const uploaded = async (orderId: string) => {
    const id = randomUUID();
    const t = await raw(tech.token, "POST", "/uploads", { workOrderId: orderId, photoId: id });
    if (t.json?.signedUrl) await upload(photoFile(id), t.json.signedUrl);
    return id;
  };
  const photoBody = (id: string, itemId: string | null) => ({
    photoId: id,
    itemId,
    roomId: null,
    takenAt: null,
    latitude: null,
    longitude: null,
  });
  const newMeter = async (label: string) =>
    must(
      await d.sb
        .from("meter")
        .insert({
          tenant_id: tenantId,
          property_id: propertyId,
          meter_type: "water",
          label,
          unit: "m3",
        })
        .select("id")
        .single(),
      "meter",
    ).id as string;

  // --- The same visit once through the single endpoints, once as one batch ---------------------
  const door = randomUUID();
  const parityItems = [{ id: door, text: "Provjeriti vrata", photoRequired: true, perRoom: false }];
  const meterS = await newMeter(`E2E Voda S ${tag}`);
  const meterB = await newMeter(`E2E Voda B ${tag}`);
  const orderS = await order(parityItems);
  const orderB = await order(parityItems);
  // Start first (an upload needs the order in progress): one through its endpoint, one as a
  // batch of one command; then the photos are uploaded, and the other writes follow the same way.
  const startBody = { latitude: 45.1451, longitude: 17.2541 };
  const startS = await call(
    tech.token,
    "POST",
    `/work-orders/${orderS}/start`,
    startBody,
    randomUUID(),
  );
  const startB = await call(tech.token, "POST", "/sync", {
    commands: [{ id: randomUUID(), type: "start", workOrderId: orderB, body: startBody }],
  });
  const photoS = await uploaded(orderS);
  const photoB = await uploaded(orderB);
  const meterPhotoS = await uploaded(orderS);
  const meterPhotoB = await uploaded(orderB);
  const readingS = randomUUID();
  const readingB = randomUUID();
  const steps = (o: string, photo: string, meterPhoto: string, meterId: string, reading: string) =>
    [
      [
        "answers",
        "PUT",
        `/work-orders/${o}/answers`,
        { answers: [{ itemId: door, roomId: null, result: "ok" }] },
      ],
      ["photo", "POST", `/work-orders/${o}/photos`, photoBody(photo, door)],
      ["photo", "POST", `/work-orders/${o}/photos`, photoBody(meterPhoto, null)],
      [
        "meterReadings",
        "PUT",
        `/work-orders/${o}/meter-readings`,
        { readings: [{ id: reading, meterId, value: 12.5, photoId: meterPhoto }] },
      ],
      ["submit", "POST", `/work-orders/${o}/submit`, { timeSpentMinutes: 30 }],
    ] as const;
  const singleKeys = steps(orderS, photoS, meterPhotoS, meterS, readingS).map(() => randomUUID());
  const singleAnswers = [];
  for (const [i, [, method, path, body]] of steps(
    orderS,
    photoS,
    meterPhotoS,
    meterS,
    readingS,
  ).entries()) {
    singleAnswers.push(await call(tech.token, method, path, body, singleKeys[i]));
  }
  singleAnswers.unshift(startS);
  const batch = await call(tech.token, "POST", "/sync", {
    commands: steps(orderB, photoB, meterPhotoB, meterB, readingB).map(([type, , , body]) => ({
      id: randomUUID(),
      type,
      workOrderId: orderB,
      body,
    })),
  });
  const same: Record<string, string> = {
    [orderS]: "ORDER",
    [orderB]: "ORDER",
    [photoS]: "PHOTO",
    [photoB]: "PHOTO",
    [meterPhotoS]: "METER_PHOTO",
    [meterPhotoB]: "METER_PHOTO",
    [readingS]: "READING",
    [readingB]: "READING",
    [meterS]: "METER_OF_ORDER",
    [meterB]: "METER_OF_ORDER",
  };
  // Server-made ids, times and signed links differ by nature; everything else must not.
  const normalize = (value: unknown) =>
    JSON.stringify(value, (_key, v) => {
      if (typeof v !== "string") return v;
      if (same[v]) return same[v];
      if (/^https?:\/\//.test(v)) return "URL";
      if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return "TIME";
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v)) return "ID";
      if (v.includes(`Voda S ${tag}`) || v.includes(`Voda B ${tag}`)) return "METER_LABEL";
      return v;
    });
  const batchResults: any[] = [...(startB.json?.results ?? []), ...(batch.json?.results ?? [])];
  check(
    "batch: every command accepted (200)",
    startB.status === 200 &&
      batch.status === 200 &&
      batchResults.length === 6 &&
      batchResults.every((r) => r.status === 200),
    JSON.stringify(batchResults.map((r) => [r.status, r.body?.reason])),
  );
  check(
    "batch vs single endpoints: the same answers, command by command",
    singleAnswers.every(
      (s, i) =>
        s.status === batchResults[i]?.status &&
        normalize(s.json) === normalize(batchResults[i]?.body),
    ),
    singleAnswers.map((s, i) => `${s.status}/${batchResults[i]?.status}`).join(" "),
  );
  const rowsOf = async (o: string) => ({
    order: must(
      await admin
        .from("work_order")
        .select(
          "status, performed_by, entered_by, entered_via, start_latitude, start_longitude, time_spent_minutes, published_at",
        )
        .eq("id", o)
        .single(),
      "order row",
    ),
    answers: must(
      await admin
        .from("checklist_answer")
        .select("item_id, room_id, result, note, urgency, resolved_on_site")
        .eq("work_order_id", o),
      "answer rows",
    ),
    photos: must(
      await admin
        .from("photo")
        .select("id, answer_id, room_id, content_type, size_bytes, uploaded_by, deleted_at")
        .eq("work_order_id", o)
        .order("answer_id", { nullsFirst: true }),
      "photo rows",
    ).map((p: any) => ({ ...p, answer_id: p.answer_id ? "ANSWER" : null })),
    readings: must(
      await admin
        .from("meter_reading")
        .select("id, meter_id, value, photo_id, warning")
        .eq("work_order_id", o),
      "reading rows",
    ),
  });
  const rowsS = await rowsOf(orderS);
  const rowsB = await rowsOf(orderB);
  check(
    "batch vs single endpoints: the same rows",
    rowsS.answers.length === 1 &&
      rowsS.photos.length === 2 &&
      rowsS.readings.length === 1 &&
      normalize(rowsS) === normalize(rowsB),
    normalize(rowsS) === normalize(rowsB) ? "" : `${normalize(rowsS)} vs ${normalize(rowsB)}`,
  );

  // --- The Idempotency-Key ---------------------------------------------------------------------
  const [, answersMethod, answersPath, answersBody] = steps(
    orderS,
    photoS,
    meterPhotoS,
    meterS,
    readingS,
  )[0];
  const replayed = await call(tech.token, answersMethod, answersPath, answersBody, singleKeys[0]);
  check(
    "key: the same request again gets the stored answer (even after submit)",
    replayed.status === 200 &&
      JSON.stringify(replayed.json) === JSON.stringify(singleAnswers[1].json),
    `${replayed.status}`,
  );
  const reused = await call(
    tech.token,
    answersMethod,
    answersPath,
    { answers: [{ itemId: door, roomId: null, result: "issue", note: "Brava" }] },
    singleKeys[0],
  );
  check(
    "key: the same key with another body is refused (422, idempotency_key_reused)",
    reused.status === 422 && reused.json?.reason === "idempotency_key_reused",
    `${reused.status} ${reused.json?.reason}`,
  );
  const otherUsersKey = await call(
    tech2.token,
    answersMethod,
    answersPath,
    answersBody,
    singleKeys[0],
  );
  check(
    "key: another user's same key is theirs, not a replay (404: not their order)",
    otherUsersKey.status === 404 && otherUsersKey.json?.reason === "work_order_not_found",
    `${otherUsersKey.status} ${otherUsersKey.json?.reason}`,
  );
  const stored = await admin
    .from("api_idempotency")
    .select("key, status, expires_at, created_at")
    .eq("user_id", tech.id);
  const keptDays = stored.data?.length
    ? (Date.parse(stored.data[0].expires_at) - Date.parse(stored.data[0].created_at)) / 86_400_000
    : 0;
  check(
    "key store: the technician's successful writes, kept 30 days, refusals not stored",
    (stored.data ?? []).length >= 12 &&
      (stored.data ?? []).every((r: any) => r.status === 200) &&
      Math.round(keptDays) === 30,
    `${stored.data?.length} rows, ${keptDays.toFixed(2)} days`,
  );

  // --- Removing a wrong photo before submit ----------------------------------------------------
  const lamp = randomUUID();
  const removal = await order([
    { id: lamp, text: "Provjeriti rasvjetu", photoRequired: false, perRoom: false },
  ]);
  const meterR = await newMeter(`E2E Voda R ${tag}`);
  await call(tech.token, "POST", `/work-orders/${removal}/start`, {
    latitude: null,
    longitude: null,
  });
  await call(tech.token, "PUT", `/work-orders/${removal}/answers`, {
    answers: [{ itemId: lamp, roomId: null, result: "ok" }],
  });
  const wrongPhoto = await uploaded(removal);
  await call(tech.token, "POST", `/work-orders/${removal}/photos`, photoBody(wrongPhoto, null));
  const readingR = randomUUID();
  await call(tech.token, "PUT", `/work-orders/${removal}/meter-readings`, {
    readings: [{ id: readingR, meterId: meterR, value: 3, photoId: wrongPhoto }],
  });
  const strangerRemoves = await call(
    tech2.token,
    "DELETE",
    `/work-orders/${removal}/photos/${wrongPhoto}`,
    undefined,
    randomUUID(),
  );
  check(
    "remove photo: another technician finds no order (404)",
    strangerRemoves.status === 404 && strangerRemoves.json?.reason === "work_order_not_found",
    `${strangerRemoves.status}`,
  );
  const removeKey = randomUUID();
  const removed = await call(
    tech.token,
    "DELETE",
    `/work-orders/${removal}/photos/${wrongPhoto}`,
    undefined,
    removeKey,
  );
  check(
    "remove photo: 200, gone from the report, the reading has no photo now",
    removed.status === 200 &&
      !removed.json.photos.some((p: any) => p.id === wrongPhoto) &&
      removed.json.readings[0]?.photoId === null,
    `${removed.status} ${JSON.stringify(removed.json?.readings)}`,
  );
  const removedRow = must(
    await admin.from("photo").select("deleted_at").eq("id", wrongPhoto).single(),
    "removed photo",
  );
  const removalAudit = must(
    await admin
      .from("audit_log")
      .select("action, actor_id")
      .eq("object_type", "photo")
      .eq("object_id", wrongPhoto),
    "removal audit",
  );
  check(
    "remove photo: soft delete (the row stays) and one audit row by the technician",
    removedRow.deleted_at !== null &&
      removalAudit.length === 1 &&
      removalAudit[0].action === "delete" &&
      removalAudit[0].actor_id === tech.id,
    JSON.stringify(removalAudit),
  );
  const removedAgain = await call(
    tech.token,
    "DELETE",
    `/work-orders/${removal}/photos/${wrongPhoto}`,
    undefined,
    randomUUID(),
  );
  check(
    "remove photo: removing again is a no-op (200, still one audit row)",
    removedAgain.status === 200 &&
      must(
        await admin
          .from("audit_log")
          .select("id")
          .eq("object_type", "photo")
          .eq("object_id", wrongPhoto),
        "audit again",
      ).length === 1,
  );
  const noMeterPhoto = await call(tech.token, "POST", `/work-orders/${removal}/submit`, {
    timeSpentMinutes: 20,
  });
  check(
    "remove photo: submit now asks for the meter photo (422)",
    noMeterPhoto.status === 422 &&
      noMeterPhoto.json?.reason === "incomplete" &&
      noMeterPhoto.json?.details?.missingMeterPhotos?.[0]?.readingId === readingR,
    `${noMeterPhoto.status} ${JSON.stringify(noMeterPhoto.json?.details)}`,
  );

  // --- Rejection reasons and the batch's skip rule ---------------------------------------------
  const refusedBatch = await call(tech.token, "POST", "/sync", {
    commands: [
      {
        id: randomUUID(),
        type: "photo",
        workOrderId: removal,
        body: photoBody(await uploaded(removal), randomUUID()),
      },
      { id: randomUUID(), type: "submit", workOrderId: removal, body: { timeSpentMinutes: 20 } },
    ],
  });
  const refusedResults: any[] = refusedBatch.json?.results ?? [];
  check(
    "batch: a refused command (reason code), then the rest of that order skipped (424)",
    refusedResults[0]?.status === 400 &&
      refusedResults[0]?.body?.reason === "item_not_on_checklist" &&
      refusedResults[1]?.status === 424 &&
      refusedResults[1]?.body?.reason === "earlier_command_failed",
    JSON.stringify(refusedResults.map((r) => [r.status, r.body?.reason])),
  );

  // --- GET /sync ----------------------------------------------------------------------------
  const cancelledOrder = await order([]);
  const firstSync = await call(tech.token, "GET", "/sync");
  const assignedIds = (firstSync.json?.assigned ?? []).map((a: any) => a.id);
  const removalDetail = (firstSync.json?.changed ?? []).find((o: any) => o.id === removal);
  check(
    "sync: the technician's assigned orders with versions, changed ones in detail",
    firstSync.status === 200 &&
      assignedIds.includes(removal) &&
      assignedIds.includes(cancelledOrder) &&
      !assignedIds.includes(moved) &&
      removalDetail?.status === "in_progress" &&
      typeof firstSync.json.cursor === "string",
    `${firstSync.status} ${assignedIds.length} assigned`,
  );
  check(
    "sync: no access details in the detail, only whether they exist",
    removalDetail !== undefined &&
      "hasAccessDetails" in removalDetail &&
      !/door|keyLocation|alarm|neighbo/i.test(JSON.stringify(firstSync.json)),
  );
  const newest = (firstSync.json?.assigned ?? [])
    .map((a: any) => a.updatedAt)
    .sort()
    .at(-1);
  const quiet = await call(tech.token, "GET", `/sync?since=${encodeURIComponent(newest)}`);
  check(
    "sync since the newest version: nothing changed",
    quiet.status === 200 && quiet.json.changed.length === 0 && quiet.json.more === false,
    `${quiet.status} ${quiet.json?.changed?.length}`,
  );
  must(
    await d.sb
      .from("work_order")
      .update({ status: "cancelled", cancel_reason: "E2E otkazano" })
      .eq("id", cancelledOrder),
    "cancel order",
  );
  const afterCancel = await call(tech.token, "GET", `/sync?held=${cancelledOrder},${moved}`);
  check(
    "sync: a held order cancelled while assigned is named; a reassigned one is not",
    afterCancel.status === 200 &&
      JSON.stringify(afterCancel.json.cancelled) === JSON.stringify([cancelledOrder]) &&
      !afterCancel.json.assigned.some((a: any) => a.id === cancelledOrder),
    JSON.stringify(afterCancel.json?.cancelled),
  );
  const badQuery = await call(tech.token, "GET", "/sync?held=nope");
  check("sync: an invalid query is 400", badQuery.status === 400, `${badQuery.status}`);

  // ===== Field app PR 3b: the phone's copy of the orders and what happens to held orders ======
  // The app's own sync (lib/offline/sync.ts) and visit service on a fresh local database.
  const db3b = await createTestLocalDb();
  try {
    const api3b = createApiClient({
      baseUrl: portal,
      getAccessToken: async () => tech.token,
      timeoutMs: 60_000,
    });
    const store3b = createVisitStore(db3b, tech.id);
    const cache = createOrderCache(db3b, tech.id);
    const heard: SyncOrdersResult[] = [];
    const app = createVisitService({
      store: store3b,
      execute: createCommandExecutor({ api: api3b, upload }),
      deleteFile: async (uri: string) => rmSync(uri, { force: true }),
      newId: randomUUID,
      now: () => new Date(),
      pullOrders: () => syncOrders({ api: api3b, cache, store: store3b }),
      onOrders: (result) => void heard.push(result),
    });
    const heating = randomUUID();
    const copyOrder = await order([
      { id: heating, text: "Provjeriti grijanje", photoRequired: false, perRoom: false },
    ]);
    await app.sync();
    check(
      "3b: the first sync fills the phone's copy, without access details",
      (await cache.get(copyOrder))?.id === copyOrder &&
        (await cache.syncedAt()) !== null &&
        app.ordersError() === null &&
        !/door|keyLocation|alarm|neighbo/i.test(JSON.stringify(await cache.list())),
      String(app.ordersError()?.message ?? ""),
    );
    check(
      "3b: the first fill reports no office changes",
      heard.every((r) => r.officeChanges.length === 0),
    );

    must(
      await d.sb
        .from("work_order")
        .update({ description: `E2E ${tag} kancelarija promijenila` })
        .eq("id", copyOrder),
      "office change",
    );
    heard.length = 0;
    await app.sync();
    const notice = heard.flatMap((r) => r.officeChanges).find((c) => c.orderId === copyOrder);
    check(
      "3b: the office's change is noticed and kept for the banner",
      notice?.fields.includes("description") === true &&
        (await cache.officeChange(copyOrder))?.includes("description") === true &&
        (await cache.get(copyOrder))?.description === `E2E ${tag} kancelarija promijenila`,
      JSON.stringify(notice),
    );

    // Removing one's own photos before submit, a meter photo included.
    await app.start(copyOrder, { latitude: 45.1451, longitude: 17.2541 });
    await app.answer(copyOrder, {
      itemId: heating,
      roomId: null,
      result: "ok",
      note: null,
      urgency: null,
      resolvedOnSite: false,
    });
    const itemPhoto = randomUUID();
    await app.addPhoto(copyOrder, {
      id: itemPhoto,
      itemId: heating,
      roomId: null,
      meterId: null,
      fileUri: photoFile(itemPhoto),
      takenAt: daysAgo(0),
      latitude: null,
      longitude: null,
    });
    const readingPhoto = randomUUID();
    await app.addPhoto(copyOrder, {
      id: readingPhoto,
      itemId: null,
      roomId: null,
      meterId: meter,
      fileUri: photoFile(readingPhoto),
      takenAt: daysAgo(0),
      latitude: null,
      longitude: null,
    });
    const copyMeter = (await cache.get(copyOrder))!.meters.find((m) => m.id === meter)!;
    await app.saveReading(copyOrder, copyMeter, 2000, readingPhoto);
    await app.idle();
    await app.removePhoto(copyOrder, itemPhoto);
    await app.removePhoto(copyOrder, readingPhoto);
    await app.idle();
    const removedRows = must(
      await admin.from("photo").select("id, deleted_at").in("id", [itemPhoto, readingPhoto]),
      "removed photos",
    );
    const copyReading = must(
      await admin.from("meter_reading").select("photo_id").eq("work_order_id", copyOrder).single(),
      "reading",
    );
    const copyDraft = await app.get(copyOrder);
    check(
      "3b: removed photos are soft-deleted on the server and the reading loses its photo",
      removedRows.length === 2 &&
        removedRows.every((p: any) => p.deleted_at !== null) &&
        copyReading.photo_id === null &&
        copyDraft?.photos.length === 0 &&
        copyDraft?.readings[0]?.photoId === null &&
        (await app.unsent(copyOrder)).pending === 0,
      JSON.stringify({ removedRows, copyReading, unsent: await app.unsent(copyOrder) }),
    );

    // Taken away before the start reached the server: blocked, kept; assigned back: sent.
    const awayOrder = await order([]);
    await app.sync();
    must(
      await d.sb.from("work_order").update({ technician_id: tech2.id }).eq("id", awayOrder),
      "reassign",
    );
    await store3b.start(awayOrder, randomUUID(), {
      startedAt: new Date().toISOString(),
      latitude: null,
      longitude: null,
    });
    await app.sync();
    const awayDraft = await app.get(awayOrder);
    check(
      "3b: taken away: blocked as unassigned, the start kept, the order gone from the copy",
      awayDraft?.blocked === "unassigned" &&
        (await app.unsent(awayOrder)).pending + (await app.unsent(awayOrder)).failed === 1 &&
        (await cache.get(awayOrder)) === null,
      JSON.stringify({ blocked: awayDraft?.blocked, unsent: await app.unsent(awayOrder) }),
    );
    must(
      await d.sb.from("work_order").update({ technician_id: tech.id }).eq("id", awayOrder),
      "assign back",
    );
    heard.length = 0;
    await app.sync();
    await app.idle();
    const awayStatus = must(
      await admin.from("work_order").select("status").eq("id", awayOrder).single(),
      "status",
    ).status;
    check(
      "3b: assigned back: unblocked by sync and the start sent",
      heard.some((r) => r.reassigned.includes(awayOrder)) &&
        (await app.get(awayOrder))?.blocked === null &&
        (await app.unsent(awayOrder)).pending === 0 &&
        awayStatus === "in_progress",
      JSON.stringify({ awayStatus, unsent: await app.unsent(awayOrder) }),
    );

    // Cancelled while the phone held data: blocked as cancelled; only then may it be discarded.
    const goneOrder = await order([]);
    await app.sync();
    must(
      await d.sb
        .from("work_order")
        .update({ status: "cancelled", cancel_reason: "E2E otkazano" })
        .eq("id", goneOrder),
      "cancel",
    );
    await store3b.start(goneOrder, randomUUID(), {
      startedAt: new Date().toISOString(),
      latitude: null,
      longitude: null,
    });
    check(
      "3b: discard is refused before the order is known as cancelled",
      !(await app.discard(goneOrder)),
    );
    await app.sync();
    const goneDraft = await app.get(goneOrder);
    const goneStart = (await app.commands(goneOrder))[0];
    check(
      "3b: cancelled: blocked as cancelled, a refused start carries a reason code",
      goneDraft?.blocked === "cancelled" &&
        (goneStart?.state !== "failed" || typeof goneStart.error?.reason === "string"),
      JSON.stringify({
        blocked: goneDraft?.blocked,
        start: goneStart?.state,
        error: goneStart?.error,
      }),
    );
    check(
      "3b: 'Odbaci lokalne podatke' removes the cancelled order's data from the phone",
      (await app.discard(goneOrder)) &&
        (await app.get(goneOrder)) === null &&
        (await app.unsent(goneOrder)).pending + (await app.unsent(goneOrder)).failed === 0,
    );
  } finally {
    db3b.close();
  }

  // --- PR 4: office phone, the last visits, the urgent finding and the call ------------------
  const boss = await person("admin");
  const before = must(
    await admin.from("tenant").select("settings").eq("id", tenantId).single(),
    "tenant settings",
  ).settings?.phones?.office as string | undefined;
  const testPhone = "+387 51 000 111";
  try {
    const set = await boss.sb.rpc("set_tenant_phone", { p_kind: "office", p_phone: testPhone });
    const refused = await d.sb.rpc("set_tenant_phone", { p_kind: "office", p_phone: "051 1" });
    check(
      "office phone: an admin sets it, a dispatcher may not",
      !set.error && refused.error?.code === "42501",
      `${set.error?.message ?? ""} ${refused.error?.code}`,
    );
    const me4 = await phone(tech.token, tech.id, db).api.get("/api/v1/me", meSchema);
    check("GET /me: the office phone for the technician", me4.phones.office === testPhone);

    // The earlier visits, published by the office, are the property's history.
    for (const id of orderIds.slice(0, 2)) {
      const state = must(
        await admin.from("work_order").select("status").eq("id", id).single(),
        "earlier status",
      ).status;
      if (state === "completed") {
        const p = await raw(d.token, "POST", `/work-orders/${id}/publish`, {});
        if (p.status !== 200) throw new Error(`publish: ${p.status}`);
      }
    }
    const urgentItem = randomUUID();
    const urgentOrder = await order([
      { id: urgentItem, text: "Curenje vode", photoRequired: false, perRoom: true },
    ]);
    const hist = await raw(tech.token, "GET", `/work-orders/${urgentOrder}/history`);
    const parsed = fieldHistorySchema.safeParse(hist.json);
    const keys = parsed.success
      ? [...new Set(parsed.data.visits.flatMap((v) => Object.keys(v)))].sort().join(",")
      : "";
    check(
      "history: the published earlier visits with their readings, nothing else",
      hist.status === 200 &&
        parsed.success &&
        parsed.data.visits.length <= 3 &&
        parsed.data.visits.some(
          (v) => v.id === orderIds[1] && v.readings.some((r) => r.value === 1100),
        ) &&
        Object.keys(hist.json.visits[0] ?? {})
          .sort()
          .join(",") === keys &&
        keys === "completedAt,findings,id,readings,type",
      `${hist.status} ${JSON.stringify(hist.json)?.slice(0, 200)}`,
    );
    const other = await raw(tech2.token, "GET", `/work-orders/${urgentOrder}/history`);
    check("history: another technician gets 404", other.status === 404, String(other.status));

    // The app keeps it on the phone.
    const cache4 = createOrderCache(db, tech.id);
    const history4 = createHistoryCache(db, tech.id);
    const app4 = phone(tech.token, tech.id, db);
    await syncOrders({ api: app4.api, cache: cache4, store: app4.store });
    await refreshHistories({ api: app4.api, cache: cache4, history: history4 });
    check(
      "app: the last visits are kept on the phone",
      (await history4.get(urgentOrder))?.visits.some((v) => v.id === orderIds[1]) === true,
    );

    // "Hitno" raises the alert; the call is recorded on it.
    await app4.service.start(urgentOrder, null);
    await app4.service.answer(urgentOrder, {
      itemId: urgentItem,
      roomId: kitchen,
      result: "issue",
      note: "Pukla cijev ispod sudopera",
      urgency: "urgent",
      resolvedOnSite: false,
    });
    await app4.service.urgentCall(urgentOrder, urgentItem, kitchen);
    await app4.service.idle();
    const alert = must(
      await admin
        .from("field_alert")
        .select("id, raised_by, called_office_at, acknowledged_at")
        .eq("work_order_id", urgentOrder),
      "alert",
    );
    check(
      "urgent finding: one alert, raised by the technician, the call recorded",
      alert.length === 1 &&
        alert[0].raised_by === tech.id &&
        alert[0].called_office_at !== null &&
        alert[0].acknowledged_at === null,
      JSON.stringify(alert),
    );
    check(
      "…nothing left unsent on the phone",
      (await app4.service.unsent(urgentOrder)).pending === 0,
    );
    const list = await raw(d.token, "GET", "/field-alerts");
    check(
      "portal: the office sees the open alert with the property and the call",
      list.status === 200 &&
        list.json.alerts.some(
          (a: any) =>
            a.id === alert[0]?.id &&
            a.itemLabel === "Curenje vode" &&
            a.roomName === "Kuhinja" &&
            a.calledOfficeAt !== null,
        ),
      `${list.status} ${JSON.stringify(list.json)?.slice(0, 200)}`,
    );
    const techList = await raw(tech.token, "GET", "/field-alerts");
    check(
      "portal: a technician may not read alerts",
      techList.status === 403,
      String(techList.status),
    );
    const ack = await d.sb.rpc("acknowledge_field_alert", { p_alert_id: alert[0]?.id });
    const after = await raw(d.token, "GET", "/field-alerts");
    check(
      'portal: "Preuzeto" takes it off the list',
      !ack.error && !after.json.alerts.some((a: any) => a.id === alert[0]?.id),
      ack.error?.message ?? "",
    );
    const audits = must(
      await admin
        .from("audit_log")
        .select("action")
        .eq("object_type", "field_alert")
        .eq("object_id", alert[0]?.id),
      "alert audit",
    );
    check(
      "audit: raised, called and taken over",
      audits.filter((a: any) => a.action === "insert").length === 1 &&
        audits.filter((a: any) => a.action === "update").length === 2,
      JSON.stringify(audits),
    );
  } finally {
    // The development tenant's own office phone is put back.
    const restored = await boss.sb.rpc("set_tenant_phone", {
      p_kind: "office",
      p_phone: before ?? null,
    });
    if (restored.error)
      console.log(`cleanup FAILED for the office phone: ${restored.error.message}`);
  }
} catch (error) {
  failures++;
  console.log(
    "ERROR",
    error instanceof ApiError ? `${error.kind} ${error.status} ${error.message}` : error,
  );
} finally {
  db.close();
  rmSync(files, { recursive: true, force: true });
  if (orderIds.length) {
    const photos = must(
      await admin.from("photo").select("id, storage_path").in("work_order_id", orderIds),
      "photos",
    );
    if (photos.length) {
      const removed = await admin.storage
        .from("property-photos")
        .remove(photos.map((p: any) => p.storage_path));
      console.log(
        removed.error
          ? `cleanup FAILED for Storage: ${removed.error.message}`
          : `cleanup: ${photos.length} Storage objects removed`,
      );
    }
    for (const table of ["meter_reading", "photo"]) {
      const r = await admin.from(table).delete().in("work_order_id", orderIds);
      if (r.error) console.log(`cleanup FAILED for ${table}: ${r.error.message}`);
    }
    // Uploads that were never confirmed (the refused photos) under each order's folder.
    let stray = 0;
    for (const orderId of orderIds) {
      const folder = `${tenantId}/${propertyId}/work-orders/${orderId}`;
      const listed = await admin.storage.from("property-photos").list(folder, { limit: 100 });
      const names = (listed.data ?? []).map((o: any) => `${folder}/${o.name}`);
      if (names.length) {
        const r = await admin.storage.from("property-photos").remove(names);
        if (r.error) console.log(`cleanup FAILED for stray uploads: ${r.error.message}`);
        else stray += names.length;
      }
    }
    console.log(`cleanup: ${stray} unconfirmed uploads removed`);
    // Urgent finding alerts (PR 4) point at answers and orders: they go first.
    const alerts = await admin.from("field_alert").delete().in("work_order_id", orderIds);
    if (alerts.error) console.log(`cleanup FAILED for alerts: ${alerts.error.message}`);
    const answers = await admin.from("checklist_answer").delete().in("work_order_id", orderIds);
    if (answers.error) console.log(`cleanup FAILED for answers: ${answers.error.message}`);
    const r = await admin
      .from("work_order")
      .delete()
      .in("id", [...orderIds].reverse());
    console.log(
      r.error
        ? `cleanup FAILED for work orders: ${r.error.message}`
        : `cleanup: ${orderIds.length} work orders deleted`,
    );
  }
  if (templateIds.length) {
    const t = await admin.from("checklist_template").delete().in("id", templateIds);
    console.log(
      t.error
        ? `cleanup FAILED for templates: ${t.error.message}`
        : `cleanup: ${templateIds.length} templates deleted`,
    );
  }
  for (const id of [propertyId, otherPropertyId]) {
    if (!id) continue;
    for (const table of ["meter", "room"]) {
      const r = await admin.from(table).delete().eq("property_id", id);
      if (r.error) console.log(`cleanup FAILED for ${table}: ${r.error.message}`);
    }
    const p = await admin.from("property").delete().eq("id", id);
    if (p.error) console.log(`cleanup FAILED for a property: ${p.error.message}`);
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
    // The Idempotency-Key store keeps rows per user (field app PR 3a).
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
  console.log(`residue: test profiles ${left.count}, test properties ${leftProps.count}`);
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
