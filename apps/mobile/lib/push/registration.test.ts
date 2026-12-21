import { describe, expect, it } from "vitest";
import type { ApiClient } from "../api/client";
import type { KeyValueStore } from "../profile/service";
import { createPushRegistration, type RemovalResult } from "./registration";

function memoryStore(): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}

function setup({
  token = "ExponentPushToken[one]" as string | null,
  removal = (): RemovalResult => "done",
  failSend = false,
} = {}) {
  const store = memoryStore();
  const sent: { path: string; body: unknown }[] = [];
  const removed: { id: string; secret: string }[] = [];
  let ids = 0;
  let secrets = 0;
  let currentToken = token;
  const api = {
    get: async () => {
      throw new Error("no reads");
    },
    send: async (_method: string, path: string, _schema: unknown, options?: { body?: unknown }) => {
      if (failSend) throw new Error("offline");
      sent.push({ path, body: options?.body });
      return { registered: true };
    },
  } as unknown as ApiClient;
  const make = (userId: string) =>
    createPushRegistration({
      api,
      store,
      userId,
      platform: "android",
      getToken: async () => currentToken,
      removeDevice: async (installation) => {
        const result = removal();
        if (result === "done") removed.push(installation);
        return result;
      },
      newId: () => `id-${++ids}`,
      newSecret: () => `secret-${++secrets}`,
    });
  return {
    store,
    sent,
    removed,
    make,
    setToken: (value: string | null) => {
      currentToken = value;
    },
  };
}

describe("push registration", () => {
  it("registers once per user, installation and token; again when the token changes", async () => {
    const { sent, make, setToken } = setup();
    const push = make("user-a");
    expect(await push.register()).toBe("registered");
    expect(await push.register()).toBe("unchanged");
    setToken("ExponentPushToken[two]");
    expect(await push.register()).toBe("registered");
    expect(await push.register({ force: true })).toBe("registered");
    expect(sent.map((s) => s.body)).toEqual([
      {
        installationId: "id-1",
        token: "ExponentPushToken[one]",
        platform: "android",
        secret: "secret-1",
      },
      {
        installationId: "id-1",
        token: "ExponentPushToken[two]",
        platform: "android",
        secret: "secret-1",
      },
      {
        installationId: "id-1",
        token: "ExponentPushToken[two]",
        platform: "android",
        secret: "secret-1",
      },
    ]);
    expect(sent[0]!.path).toBe("/api/v1/push-devices");
  });

  it("without a token (no permission, Expo Go) nothing is sent", async () => {
    const { sent, make } = setup({ token: null });
    expect(await make("user-a").register()).toBe("no-token");
    expect(sent).toEqual([]);
  });

  it("a failed registration is tried again next time", async () => {
    const ctx = setup({ failSend: true });
    await expect(ctx.make("user-a").register()).rejects.toThrow("offline");
    expect(ctx.store.values.has("push-registered")).toBe(false);
  });

  it("sign-out removes the phone with its secret and renews the installation", async () => {
    const { removed, sent, make } = setup();
    await make("user-a").register();
    await make("user-a").unregister();
    expect(removed).toEqual([{ id: "id-1", secret: "secret-1" }]);
    // The next user registers a new installation: a late removal cannot touch it.
    await make("user-b").register();
    const next = sent.at(-1)!.body as { installationId: string; secret: string };
    expect(next.installationId).not.toBe("id-1");
    expect(next.secret).toBe("secret-2");
  });

  it("offline at sign-out: the removal waits and goes before the next registration", async () => {
    let online = false;
    const ctx = setup({ removal: () => (online ? "done" : "retry") });
    await ctx.make("user-a").register();
    await ctx.make("user-a").unregister();
    expect(ctx.removed).toEqual([]);
    expect(JSON.parse(ctx.store.values.get("push-removals")!)).toEqual([
      { id: "id-1", secret: "secret-1" },
    ]);
    online = true;
    await ctx.make("user-b").register();
    expect(ctx.removed).toEqual([{ id: "id-1", secret: "secret-1" }]);
    expect(ctx.store.values.has("push-removals")).toBe(false);
  });

  it("sign-out without a registration only renews the installation", async () => {
    const { removed, store, make } = setup();
    await make("user-a").unregister();
    expect(removed).toEqual([]);
    expect(JSON.parse(store.values.get("push-installation")!)).toEqual({
      id: "id-1",
      secret: "secret-1",
    });
  });
});
