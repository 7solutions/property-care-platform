import type { Me } from "@pcp/shared";
import { describe, expect, it } from "vitest";
import { ApiError, type ApiClient } from "../api/client";
import { createProfileService, type KeyValueStore } from "./service";

const me: Me = {
  id: "00000000-0000-4000-8000-000000000002",
  fullName: "Ana",
  email: "t@example.com",
  role: "technician",
  tenantId: "00000000-0000-4000-8000-000000000001",
  phones: { office: null },
  phone: null,
  appLanguage: null,
  pushEnabled: true,
  officeLocation: null,
};

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => void data.set(key, value),
    remove: async (key) => void data.delete(key),
  };
}

type Sent = { method: string; path: string; body: unknown; key: string | undefined };

/** An API that answers with `answer` (a value, or an error to throw) for each request. */
function fakeApi(answers: (Me | { changed: true } | Error)[]) {
  const sent: Sent[] = [];
  const api: ApiClient = {
    get: async () => {
      throw new Error("not used");
    },
    send: async (method, path, schema, options) => {
      sent.push({ method, path, body: options?.body, key: options?.idempotencyKey });
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return schema.parse(answer);
    },
  };
  return { api, sent };
}

const offline = () => new ApiError("offline", null, "Network request failed");
const refused = (reason: string) =>
  new ApiError("badRequest", 400, "refused", "invalid", null, reason);

function service(answers: (Me | { changed: true } | Error)[], store = memoryStore()) {
  let n = 0;
  const { api, sent } = fakeApi(answers);
  const profile = createProfileService({
    api,
    store,
    userId: me.id,
    newKey: () => `key-${++n}`,
  });
  return { profile, sent, store };
}

describe("the own profile: sent at once, or kept until the next sync", () => {
  it("online: sent with an Idempotency-Key, nothing left waiting", async () => {
    const { profile, sent } = service([{ ...me, fullName: "Ana B" }]);
    expect(await profile.save({ fullName: "Ana B" })).toEqual({
      status: "saved",
      me: { ...me, fullName: "Ana B" },
    });
    expect(sent).toEqual([
      { method: "PATCH", path: "/api/v1/me", body: { fullName: "Ana B" }, key: "key-1" },
    ]);
    expect(await profile.pending()).toBeNull();
  });

  it("offline: the change waits; a second edit merges into it with a new key", async () => {
    const { profile, sent } = service([offline(), offline(), { ...me, phone: "065 1" }]);
    expect(await profile.save({ fullName: "Ana B" })).toEqual({ status: "queued" });
    expect(await profile.save({ phone: "065 123 456", fullName: "Ana C" })).toEqual({
      status: "queued",
    });
    expect(await profile.pending()).toEqual({ fullName: "Ana C", phone: "065 123 456" });
    expect(await profile.flush()).toEqual({ ...me, phone: "065 1" });
    expect(sent.map((s) => [s.key, s.body])).toEqual([
      ["key-1", { fullName: "Ana B" }],
      ["key-2", { fullName: "Ana C", phone: "065 123 456" }],
      ["key-2", { fullName: "Ana C", phone: "065 123 456" }],
    ]);
    expect(await profile.pending()).toBeNull();
  });

  it("a refusal is shown with its reason and not tried again", async () => {
    const { profile, sent } = service([refused("phone_invalid")]);
    expect(await profile.save({ phone: "065 123 456" })).toEqual({
      status: "refused",
      reason: "phone_invalid",
    });
    expect(await profile.pending()).toBeNull();
    expect(await profile.flush()).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("flush with nothing waiting sends nothing; clear forgets the waiting change", async () => {
    const { profile, sent } = service([offline()]);
    expect(await profile.flush()).toBeNull();
    await profile.save({ pushEnabled: false });
    await profile.clear();
    expect(await profile.pending()).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("each user has their own waiting change; a broken saved one is dropped", async () => {
    const store = memoryStore();
    store.data.set(`profile-pending-${me.id}`, "{not json");
    const { profile } = service([], store);
    expect(await profile.pending()).toBeNull();
    expect(store.data.size).toBe(0);
  });

  it("two saves at the same time are sent one after the other; neither is lost", async () => {
    const { profile, sent } = service([me, { ...me, pushEnabled: false }]);
    const [a, b] = await Promise.all([
      profile.save({ fullName: "Ana" }),
      profile.save({ pushEnabled: false }),
    ]);
    expect(a.status).toBe("saved");
    expect(b).toEqual({ status: "saved", me: { ...me, pushEnabled: false } });
    expect(sent.map((s) => [s.key, s.body])).toEqual([
      ["key-1", { fullName: "Ana" }],
      ["key-2", { pushEnabled: false }],
    ]);
    expect(await profile.pending()).toBeNull();
  });
});

describe("the password change needs a connection and is never stored", () => {
  it("changed", async () => {
    const { profile, sent, store } = service([{ changed: true }]);
    expect(await profile.changePassword("stara", "novaLozinka123")).toEqual({
      status: "changed",
    });
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/api/v1/me/password",
        body: { currentPassword: "stara", newPassword: "novaLozinka123" },
        key: "key-1",
      },
    ]);
    expect(store.data.size).toBe(0);
  });

  it("refused with the server's reason; offline says so", async () => {
    const { profile } = service([refused("current_password_wrong"), offline()]);
    expect(await profile.changePassword("x", "novaLozinka123")).toEqual({
      status: "refused",
      reason: "current_password_wrong",
    });
    expect(await profile.changePassword("x", "novaLozinka123")).toEqual({ status: "offline" });
  });

  it("too many attempts (429) is a refusal with its reason, not a connection problem", async () => {
    const limited = new ApiError(
      "server",
      429,
      "Too many",
      "rate_limited",
      null,
      "too_many_attempts",
    );
    const { profile } = service([limited]);
    expect(await profile.changePassword("x", "novaLozinka123")).toEqual({
      status: "refused",
      reason: "too_many_attempts",
    });
  });
});
