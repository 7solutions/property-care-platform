import { z } from "zod";
import type { ApiClient } from "../api/client";
import type { KeyValueStore } from "../profile/service";

// This phone's push registration (decided 2026-12-17, migration 0035). The app installation has
// its own id and a secret (kept on the phone, never per user). After sign-in, and whenever
// Expo's token changes, the phone registers for the signed-in user (POST /api/v1/push-devices,
// the server moves a phone that changed hands). At sign-out it asks the server to forget the
// phone with the secret and no session; offline, that request waits and goes at the next start.
// The installation then gets a new id and secret, so a late removal can never take away the next
// user's registration.

const installationKey = "push-installation";
const registeredKey = "push-registered";
const removalsKey = "push-removals";

const installationSchema = z.object({ id: z.string().min(1), secret: z.string().min(1) });
type Installation = z.infer<typeof installationSchema>;
const removalsSchema = z.array(installationSchema);

export type RemovalResult = "done" | "retry";

export type PushRegistration = {
  /**
   * Registers the phone for the user. Without a token (no permission, no Expo project, Expo
   * Go) it does nothing. Registers again only when the user or the token changed, or forced.
   */
  register(options?: { force?: boolean }): Promise<"registered" | "unchanged" | "no-token">;
  /** At sign-out: the server forgets this phone, now or later; the installation is renewed. */
  unregister(): Promise<void>;
  /** Sends removals that waited (at start, before anything else). */
  flushRemovals(): Promise<void>;
};

export function createPushRegistration({
  api,
  store,
  userId,
  platform,
  getToken,
  removeDevice,
  newId,
  newSecret,
}: {
  api: ApiClient;
  store: KeyValueStore;
  userId: string;
  platform: "android" | "ios";
  /** Expo's push token, or null when the phone cannot have one. */
  getToken: () => Promise<string | null>;
  /** DELETE /api/v1/push-devices/{id} with the secret: "retry" when it did not reach the server. */
  removeDevice: (installation: Installation) => Promise<RemovalResult>;
  newId: () => string;
  newSecret: () => string;
}): PushRegistration {
  async function installation(): Promise<Installation> {
    const stored = installationSchema.safeParse(parse(await store.get(installationKey)));
    if (stored.success) return stored.data;
    const fresh = { id: newId(), secret: newSecret() };
    await store.set(installationKey, JSON.stringify(fresh));
    return fresh;
  }

  async function removals(): Promise<Installation[]> {
    const stored = removalsSchema.safeParse(parse(await store.get(removalsKey)));
    return stored.success ? stored.data : [];
  }

  async function flushRemovals() {
    const waiting = await removals();
    if (waiting.length === 0) return;
    const left: Installation[] = [];
    for (const removal of waiting) {
      const result = await removeDevice(removal).catch((): RemovalResult => "retry");
      if (result === "retry") left.push(removal);
    }
    if (left.length) await store.set(removalsKey, JSON.stringify(left.slice(-10)));
    else await store.remove(removalsKey);
  }

  return {
    async register({ force = false } = {}) {
      await flushRemovals();
      const token = await getToken();
      if (!token) return "no-token";
      const own = await installation();
      const marker = `${userId}:${own.id}:${token}`;
      if (!force && (await store.get(registeredKey)) === marker) return "unchanged";
      await api.send("POST", "/api/v1/push-devices", z.object({ registered: z.literal(true) }), {
        body: { installationId: own.id, token, platform, secret: own.secret },
        idempotencyKey: newId(),
      });
      await store.set(registeredKey, marker);
      return "registered";
    },
    async unregister() {
      const stored = installationSchema.safeParse(parse(await store.get(installationKey)));
      await store.remove(registeredKey);
      // A new installation for whoever signs in next.
      await store.set(installationKey, JSON.stringify({ id: newId(), secret: newSecret() }));
      if (!stored.success) return;
      await store.set(removalsKey, JSON.stringify([...(await removals()), stored.data].slice(-10)));
      await flushRemovals();
    },
    flushRemovals,
  };
}

function parse(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
