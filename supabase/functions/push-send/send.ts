// The push sender (decided 2026-12-17, migration 0035). Runs in the Supabase Edge Function next
// to this file, started by pg_cron through pg_net; the logic is here, without imports, so the
// repo's tests (packages/db/test/push-send-function.test.ts) run it with Node. The database picks
// the due messages and the devices (public.push_claim) and keeps the results; Expo delivers.

export type PushKind = "assigned" | "rescheduled" | "unassigned" | "cancelled";
export type Language = "bs" | "de" | "en";

export type Claimed = {
  message_id: string;
  kind: PushKind;
  work_order_id: string;
  window_from: string | null;
  window_to: string | null;
  language: Language;
  devices: { device_id: string; token: string }[];
};

export type SendResult = {
  message_id: string;
  ok: boolean;
  error?: string;
  tickets?: { device_id: string; ticket_id: string }[];
  unregistered?: string[];
};

export type ReceiptResult = { ticket_id: string; unregistered: boolean };

/** The database calls (supabase-js in the function, fakes in the tests). */
export type PushApi = {
  claim(limit: number): Promise<Claimed[]>;
  record(results: SendResult[]): Promise<void>;
  receiptsDue(limit: number): Promise<{ ticket_id: string; device_id: string }[]>;
  receiptsRecord(results: ReceiptResult[]): Promise<void>;
};

/** Texts per language (texts.json, made from the app's locales by `pnpm push:texts`). */
export type PushTexts = Record<
  Language,
  { noWindow: string } & Record<PushKind, { title: string; body: string }>
>;

export type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  data: { orderId: string; kind: PushKind };
  channelId: string;
  sound: "default";
  priority: "high";
};

export type ExpoTicket =
  | { status: "ok"; id: string }
  | { status: "error"; message?: string; details?: { error?: string } };

export type ExpoReceipt =
  { status: "ok" } | { status: "error"; message?: string; details?: { error?: string } };

export type ExpoClient = {
  /** One ticket per message, in order; throws when Expo refuses the whole request. */
  send(messages: ExpoMessage[]): Promise<ExpoTicket[]>;
  receipts(ids: string[]): Promise<Record<string, ExpoReceipt>>;
};

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const sendUrl = "https://exp.host/--/api/v2/push/send";
const receiptsUrl = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo takes at most 100 messages per request and 1000 receipt ids. */
export const sendBatch = 100;
export const receiptBatch = 1000;
/** The Android channel the app creates (src/notifications.ts). */
export const channelId = "orders";
/** Properties are in Sarajevo (CLAUDE.md rule 6). */
export const timeZone = "Europe/Sarajevo";

export function createExpoClient(fetchFn: Fetch, accessToken: string | undefined): ExpoClient {
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/json",
  };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  async function post(url: string, body: unknown): Promise<unknown> {
    const response = await fetchFn(url, { method: "POST", headers, body: JSON.stringify(body) });
    const json = (await response.json().catch(() => null)) as {
      data?: unknown;
      errors?: { code?: string; message?: string }[];
    } | null;
    if (!response.ok || !json || json.errors?.length) {
      const first = json?.errors?.[0];
      throw new Error(
        `Expo ${response.status}${first ? `: ${first.code ?? ""} ${first.message ?? ""}` : ""}`,
      );
    }
    return json.data;
  }
  return {
    async send(messages) {
      const data = await post(sendUrl, messages);
      if (!Array.isArray(data) || data.length !== messages.length) {
        throw new Error("Expo answered with the wrong number of tickets");
      }
      return data as ExpoTicket[];
    },
    async receipts(ids) {
      const data = await post(receiptsUrl, { ids });
      return (data ?? {}) as Record<string, ExpoReceipt>;
    },
  };
}

/** "pon, 22. 12., 09:00–11:00" in the message's language, Sarajevo time. */
export function formatWindow(
  from: string | null,
  to: string | null,
  language: Language,
  texts: PushTexts,
): string {
  if (!from) return texts[language].noWindow;
  const locale = { bs: "bs-Latn-BA", de: "de-DE", en: "en-GB" }[language];
  const start = new Date(from);
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "numeric",
    timeZone,
  }).format(start);
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  });
  const range = to ? `${time.format(start)}–${time.format(new Date(to))}` : time.format(start);
  return `${day}, ${range}`;
}

export function messageText(
  message: Pick<Claimed, "kind" | "language" | "window_from" | "window_to">,
  texts: PushTexts,
): { title: string; body: string } {
  const language: Language = texts[message.language] ? message.language : "bs";
  const text = texts[language][message.kind];
  const when = formatWindow(message.window_from, message.window_to, language, texts);
  return { title: text.title, body: text.body.split("{when}").join(when) };
}

function errorOf(ticket: Exclude<ExpoTicket, { status: "ok" }>): string {
  return [ticket.details?.error, ticket.message].filter(Boolean).join(": ") || "Expo error";
}

/**
 * One round: the claimed messages to all their devices, in batches of 100. A message is sent
 * when at least one device took it; a device Expo no longer knows is removed; otherwise the
 * database tries again later. A refused request fails its messages, the others go on.
 */
export async function sendClaimed(
  claimed: Claimed[],
  expo: ExpoClient,
  texts: PushTexts,
): Promise<SendResult[]> {
  const outgoing: { message: Claimed; deviceId: string; expo: ExpoMessage }[] = [];
  for (const message of claimed) {
    const { title, body } = messageText(message, texts);
    for (const device of message.devices) {
      outgoing.push({
        message,
        deviceId: device.device_id,
        expo: {
          to: device.token,
          title,
          body,
          data: { orderId: message.work_order_id, kind: message.kind },
          channelId,
          sound: "default",
          priority: "high",
        },
      });
    }
  }
  const results = new Map<string, Required<SendResult>>();
  for (const message of claimed) {
    results.set(message.message_id, {
      message_id: message.message_id,
      ok: false,
      error: message.devices.length ? "" : "no device",
      tickets: [],
      unregistered: [],
    });
  }
  for (let i = 0; i < outgoing.length; i += sendBatch) {
    const batch = outgoing.slice(i, i + sendBatch);
    let tickets: ExpoTicket[];
    try {
      tickets = await expo.send(batch.map((item) => item.expo));
    } catch (error) {
      for (const item of batch) {
        const result = results.get(item.message.message_id)!;
        result.error = error instanceof Error ? error.message : String(error);
      }
      continue;
    }
    batch.forEach((item, index) => {
      const result = results.get(item.message.message_id)!;
      const ticket = tickets[index]!;
      if (ticket.status === "ok") {
        result.tickets.push({ device_id: item.deviceId, ticket_id: ticket.id });
      } else if (ticket.details?.error === "DeviceNotRegistered") {
        result.unregistered.push(item.deviceId);
      } else {
        result.error = errorOf(ticket);
      }
    });
  }
  return [...results.values()].map((result) => {
    const ok = result.tickets.length > 0;
    return {
      message_id: result.message_id,
      ok,
      ...(ok ? {} : { error: result.error || "no device took the message" }),
      tickets: result.tickets,
      unregistered: result.unregistered,
    };
  });
}

export type SendSummary = { claimed: number; sent: number; failed: number; unregistered: number };

/** Claims and sends until nothing is due, at most `rounds` rounds of `limit` messages. */
export async function runSend(
  api: PushApi,
  expo: ExpoClient,
  texts: PushTexts,
  { limit = 100, rounds = 5 }: { limit?: number; rounds?: number } = {},
): Promise<SendSummary> {
  const summary: SendSummary = { claimed: 0, sent: 0, failed: 0, unregistered: 0 };
  for (let round = 0; round < rounds; round += 1) {
    const claimed = await api.claim(limit);
    if (claimed.length === 0) break;
    const results = await sendClaimed(claimed, expo, texts);
    await api.record(results);
    summary.claimed += claimed.length;
    for (const result of results) {
      if (result.ok) summary.sent += 1;
      else summary.failed += 1;
      summary.unregistered += result.unregistered?.length ?? 0;
    }
    if (claimed.length < limit) break;
  }
  return summary;
}

export type ReceiptSummary = { checked: number; unregistered: number; errors: number };

/**
 * Reads Expo's receipts of tickets older than 15 minutes. DeviceNotRegistered removes the
 * device; a receipt Expo does not have yet stays for the next run (until the database drops
 * tickets older than a day).
 */
export async function runReceipts(api: PushApi, expo: ExpoClient): Promise<ReceiptSummary> {
  const summary: ReceiptSummary = { checked: 0, unregistered: 0, errors: 0 };
  const due = await api.receiptsDue(receiptBatch);
  for (let i = 0; i < due.length; i += receiptBatch) {
    const ids = due.slice(i, i + receiptBatch).map((t) => t.ticket_id);
    const receipts = await expo.receipts(ids);
    const results: ReceiptResult[] = [];
    for (const id of ids) {
      const receipt = receipts[id];
      if (!receipt) continue;
      const unregistered =
        receipt.status === "error" && receipt.details?.error === "DeviceNotRegistered";
      if (receipt.status === "error") summary.errors += 1;
      if (unregistered) summary.unregistered += 1;
      results.push({ ticket_id: id, unregistered });
    }
    if (results.length) await api.receiptsRecord(results);
    summary.checked += results.length;
  }
  return summary;
}

/** The shared secret in constant time (same check as jobs-storage-cleanup). */
export function authorized(given: string | null, expected: string | undefined): boolean {
  if (!expected || !given) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i += 1) difference |= (a[i] ?? 0) ^ b[i]!;
  return difference === 0;
}

export function parseMode(body: unknown): "send" | "receipts" {
  const mode = (body as { mode?: unknown } | null)?.mode;
  return mode === "receipts" ? "receipts" : "send";
}
