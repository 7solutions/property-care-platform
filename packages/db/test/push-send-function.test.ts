import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pushTextsJson, textsFile } from "../src/push-texts";
import {
  authorized,
  createExpoClient,
  formatWindow,
  messageText,
  parseMode,
  runReceipts,
  runSend,
  sendClaimed,
  type Claimed,
  type ExpoClient,
  type ExpoMessage,
  type ExpoTicket,
  type PushApi,
  type PushTexts,
  type ReceiptResult,
  type SendResult,
} from "../../../supabase/functions/push-send/send";

// The push sender's logic (supabase/functions/push-send), with Expo and the database faked. The
// database side is in push.test.ts.

const texts = JSON.parse(readFileSync(textsFile, "utf8")) as PushTexts;

const message = (overrides: Partial<Claimed> = {}): Claimed => ({
  message_id: "m1",
  kind: "assigned",
  work_order_id: "11111111-1111-4111-8111-111111111111",
  window_from: "2030-01-08T07:00:00Z",
  window_to: "2030-01-08T09:00:00Z",
  language: "bs",
  devices: [{ device_id: "d1", token: "ExponentPushToken[one]" }],
  ...overrides,
});

function fakeExpo(answer: (messages: ExpoMessage[]) => ExpoTicket[] | Error) {
  const sent: ExpoMessage[][] = [];
  const expo: ExpoClient = {
    async send(messages) {
      sent.push(messages);
      const result = answer(messages);
      if (result instanceof Error) throw result;
      return result;
    },
    async receipts() {
      return {};
    },
  };
  return { expo, sent };
}

describe("texts", () => {
  it("texts.json is the app's locales' push section (run pnpm push:texts)", () => {
    expect(readFileSync(textsFile, "utf8")).toBe(pushTextsJson());
  });

  it("the window in Sarajevo time and the message's language; no property or address", () => {
    // 07:00 UTC is 08:00 in Sarajevo in January.
    const bs = messageText(message(), texts);
    expect(bs.title).toBe(texts.bs.assigned.title);
    expect(bs.body).toContain("08:00–10:00");
    expect(bs.body).not.toContain("{when}");
    const de = messageText(message({ language: "de", kind: "cancelled" }), texts);
    expect(de.title).toBe(texts.de.cancelled.title);
    expect(de.body).toContain("08:00–10:00");
    expect(formatWindow(null, null, "en", texts)).toBe(texts.en.noWindow);
  });

  it("summer time: 07:00 UTC is 09:00 in Sarajevo", () => {
    expect(formatWindow("2030-07-08T07:00:00Z", null, "en", texts)).toContain("09:00");
  });
});

describe("sending", () => {
  it("one Expo message per device, with the order id and kind only", async () => {
    const { expo, sent } = fakeExpo((messages) =>
      messages.map((_, i) => ({ status: "ok", id: `t${i}` })),
    );
    const results = await sendClaimed(
      [
        message({
          devices: [
            { device_id: "d1", token: "ExponentPushToken[one]" },
            { device_id: "d2", token: "ExponentPushToken[two]" },
          ],
        }),
      ],
      expo,
      texts,
    );
    expect(sent[0]!.map((m) => m.to)).toEqual(["ExponentPushToken[one]", "ExponentPushToken[two]"]);
    expect(sent[0]![0]).toMatchObject({
      data: { orderId: "11111111-1111-4111-8111-111111111111", kind: "assigned" },
      channelId: "orders",
    });
    expect(Object.keys(sent[0]![0]!.data)).toEqual(["orderId", "kind"]);
    expect(results).toEqual([
      {
        message_id: "m1",
        ok: true,
        tickets: [
          { device_id: "d1", ticket_id: "t0" },
          { device_id: "d2", ticket_id: "t1" },
        ],
        unregistered: [],
      },
    ]);
  });

  it("DeviceNotRegistered removes the device; another device still makes it sent", async () => {
    const { expo } = fakeExpo(() => [
      { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      { status: "ok", id: "t1" },
    ]);
    const [result] = await sendClaimed(
      [
        message({
          devices: [
            { device_id: "d1", token: "ExponentPushToken[one]" },
            { device_id: "d2", token: "ExponentPushToken[two]" },
          ],
        }),
      ],
      expo,
      texts,
    );
    expect(result).toMatchObject({ ok: true, unregistered: ["d1"] });
  });

  it("no device took it, or Expo refused the request: failed with the reason", async () => {
    const refused = await sendClaimed(
      [message()],
      fakeExpo(() => new Error("Expo 503")).expo,
      texts,
    );
    expect(refused).toEqual([
      { message_id: "m1", ok: false, error: "Expo 503", tickets: [], unregistered: [] },
    ]);
    const rateLimited = await sendClaimed(
      [message()],
      fakeExpo(() => [
        { status: "error", message: "slow down", details: { error: "MessageRateExceeded" } },
      ]).expo,
      texts,
    );
    expect(rateLimited[0]).toMatchObject({ ok: false, error: "MessageRateExceeded: slow down" });
    const noDevice = await sendClaimed([message({ devices: [] })], fakeExpo(() => []).expo, texts);
    expect(noDevice[0]).toMatchObject({ ok: false, error: "no device" });
  });

  it("batches of 100 messages; a refused batch fails only its own messages", async () => {
    const many = Array.from({ length: 150 }, (_, i) =>
      message({
        message_id: `m${i}`,
        devices: [{ device_id: `d${i}`, token: `ExponentPushToken[t${i}]` }],
      }),
    );
    let call = 0;
    const { expo, sent } = fakeExpo((messages) =>
      call++ === 0
        ? new Error("Expo 500")
        : messages.map((_, i) => ({ status: "ok", id: `x${i}` })),
    );
    const results = await sendClaimed(many, expo, texts);
    expect(sent.map((batch) => batch.length)).toEqual([100, 50]);
    expect(results.filter((r) => r.ok)).toHaveLength(50);
    expect(results.slice(0, 100).every((r) => !r.ok)).toBe(true);
  });

  it("runSend claims until nothing is left, at most 5 rounds", async () => {
    const recorded: SendResult[][] = [];
    let claims = 0;
    const api: PushApi = {
      claim: async (limit) => {
        claims += 1;
        return claims <= 2
          ? Array.from({ length: limit }, (_, i) => message({ message_id: `${claims}-${i}` }))
          : [];
      },
      record: async (results) => void recorded.push(results),
      receiptsDue: async () => [],
      receiptsRecord: async () => {},
    };
    const { expo } = fakeExpo((messages) => messages.map((_, i) => ({ status: "ok", id: `${i}` })));
    const summary = await runSend(api, expo, texts, { limit: 3 });
    expect(summary).toEqual({ claimed: 6, sent: 6, failed: 0, unregistered: 0 });
    expect(claims).toBe(3);
    expect(recorded).toHaveLength(2);
  });
});

describe("receipts", () => {
  it("DeviceNotRegistered removes the device; a receipt not there yet waits", async () => {
    const recorded: ReceiptResult[][] = [];
    const api: PushApi = {
      claim: async () => [],
      record: async () => {},
      receiptsDue: async () => [
        { ticket_id: "a", device_id: "d1" },
        { ticket_id: "b", device_id: "d2" },
        { ticket_id: "c", device_id: "d3" },
      ],
      receiptsRecord: async (results) => void recorded.push(results),
    };
    const expo: ExpoClient = {
      send: async () => [],
      receipts: async () => ({
        a: { status: "ok" },
        b: { status: "error", details: { error: "DeviceNotRegistered" } },
      }),
    };
    expect(await runReceipts(api, expo)).toEqual({ checked: 2, unregistered: 1, errors: 1 });
    expect(recorded).toEqual([
      [
        { ticket_id: "a", unregistered: false },
        { ticket_id: "b", unregistered: true },
      ],
    ]);
  });
});

describe("the Expo client and the request", () => {
  it("sends the access token when set, and reads Expo's errors", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = createExpoClient(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ data: [{ status: "ok", id: "t" }] }), { status: 200 });
    }, "secret-token");
    await ok.send([{} as ExpoMessage]);
    expect(calls[0]!.url).toBe("https://exp.host/--/api/v2/push/send");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      "Bearer secret-token",
    );
    const none = createExpoClient(async (_url, init) => {
      calls.push({ url: "", init });
      return new Response(JSON.stringify({ data: [{ status: "ok", id: "t" }] }), { status: 200 });
    }, undefined);
    await none.send([{} as ExpoMessage]);
    expect((calls[1]!.init.headers as Record<string, string>).authorization).toBeUndefined();
    const refused = createExpoClient(
      async () =>
        new Response(JSON.stringify({ errors: [{ code: "UNAUTHORIZED", message: "bad token" }] }), {
          status: 401,
        }),
      "x",
    );
    await expect(refused.send([{} as ExpoMessage])).rejects.toThrow(
      "Expo 401: UNAUTHORIZED bad token",
    );
  });

  it("the secret check and the mode", () => {
    expect(authorized("abc", "abc")).toBe(true);
    expect(authorized("abd", "abc")).toBe(false);
    expect(authorized(null, "abc")).toBe(false);
    expect(authorized("abc", undefined)).toBe(false);
    expect(parseMode({ mode: "receipts" })).toBe("receipts");
    expect(parseMode({})).toBe("send");
    expect(parseMode(null)).toBe("send");
  });
});
