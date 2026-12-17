import { meSchema, type Me, type ProfileUpdateBody } from "@pcp/shared";
import { z } from "zod";
import { ApiError, type ApiClient } from "../api/client";

// The technician's own profile (decided 2026-12-17, migration 0034): name, phone, app language
// and notifications go through PATCH /api/v1/me with an Idempotency-Key. Without a connection a
// change waits on the phone (one waiting change per user: a newer edit merges into it and gets
// a new key) and goes with the next sync. The password change needs a connection: it is never
// stored on the phone.

/** The small key-value store the waiting change lives in (SecureStore in the app). */
export type KeyValueStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
};

const pendingSchema = z.object({
  key: z.string().min(1),
  body: z.record(z.string(), z.unknown()),
});
type Pending = { key: string; body: ProfileUpdateBody };

export type SaveResult =
  { status: "saved"; me: Me } | { status: "queued" } | { status: "refused"; reason: string | null };

export type PasswordResult =
  { status: "changed" } | { status: "refused"; reason: string | null } | { status: "offline" };

export type ProfileService = {
  /** Sends a change now; offline or with server trouble it waits for the next sync. */
  save(change: ProfileUpdateBody): Promise<SaveResult>;
  /** Sends the waiting change, if any. The new profile when it went, else null. */
  flush(): Promise<Me | null>;
  /** The waiting change (shown on the profile until it is sent). */
  pending(): Promise<ProfileUpdateBody | null>;
  /** Forgets the waiting change (sign-out). */
  clear(): Promise<void>;
  changePassword(currentPassword: string, newPassword: string): Promise<PasswordResult>;
};

const changedSchema = z.object({ changed: z.literal(true) });

export function createProfileService({
  api,
  store,
  userId,
  newKey,
}: {
  api: ApiClient;
  store: KeyValueStore;
  userId: string;
  newKey: () => string;
}): ProfileService {
  const storeKey = `profile-pending-${userId}`;
  // Every step on the waiting change runs one after the other (a save during a send waits).
  let chain: Promise<unknown> = Promise.resolve();
  function serial<T>(step: () => Promise<T>): Promise<T> {
    const run = chain.then(step, step);
    chain = run.catch(() => undefined);
    return run;
  }

  async function read(): Promise<Pending | null> {
    const raw = await store.get(storeKey);
    if (!raw) return null;
    try {
      return pendingSchema.parse(JSON.parse(raw)) as Pending;
    } catch {
      await store.remove(storeKey);
      return null;
    }
  }

  async function send(): Promise<SaveResult> {
    const pending = await read();
    if (!pending) return { status: "queued" };
    try {
      const me = await api.send("PATCH", "/api/v1/me", meSchema, {
        body: pending.body,
        idempotencyKey: pending.key,
      });
      await store.remove(storeKey);
      return { status: "saved", me };
    } catch (error) {
      if (error instanceof ApiError && !error.retryable) {
        // Refused for good (an invalid value, no longer allowed): it would never go through.
        await store.remove(storeKey);
        return { status: "refused", reason: error.reason };
      }
      return { status: "queued" };
    }
  }

  return {
    save: (change) =>
      serial(async () => {
        const pending = await read();
        const merged: Pending = { key: newKey(), body: { ...pending?.body, ...change } };
        await store.set(storeKey, JSON.stringify(merged));
        return send();
      }),
    flush: () =>
      serial(async () => {
        if (!(await read())) return null;
        const result = await send();
        return result.status === "saved" ? result.me : null;
      }),
    pending: async () => (await read())?.body ?? null,
    clear: () => serial(() => store.remove(storeKey)),
    async changePassword(currentPassword, newPassword) {
      try {
        await api.send("POST", "/api/v1/me/password", changedSchema, {
          body: { currentPassword, newPassword },
          idempotencyKey: newKey(),
        });
        return { status: "changed" };
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.kind === "offline" || error.kind === "timeout") return { status: "offline" };
          return { status: "refused", reason: error.reason };
        }
        throw error;
      }
    },
  };
}
