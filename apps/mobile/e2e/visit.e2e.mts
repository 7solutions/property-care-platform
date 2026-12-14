// End-to-end check of the field app visit (PR 2) against the development project and a running
// portal, as temporary users in the development tenant. The visit runs through the app's own code
// (local store on node:sqlite, command executor, queue, service) with the real API client; only
// the phone's file upload is replaced by fetch. Cleanup removes every row and Storage object it
// made (audit rows stay: append-only). Prints no keys, secrets or tokens.
//
// Run from the repo root: pnpm e2e:field-visit (APP_ENV=development in .env.local; the portal at
// http://localhost:3000, or set E2E_PORTAL). See docs/runbook.md.
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows without generated types */
import { fieldOrderDetailSchema, meterWarning } from "@pcp/shared";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, createApiClient } from "../lib/api/client";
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
