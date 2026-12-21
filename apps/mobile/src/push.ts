import Constants, { ExecutionEnvironment } from "expo-constants";
import { getRandomBytes, randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createPermissionWatch } from "../lib/push/permission";
import { createPushRegistration, type PushRegistration } from "../lib/push/registration";
import { base64Url } from "../lib/push/secret";
import { notificationPermission, notificationPermissionApi } from "./notifications";
import { getServices } from "./services";

// Push to the field app (decided 2026-12-17): this phone's registration for the signed-in user
// (lib/push/registration.ts) with Expo's token, SecureStore and the portal's address. Expo Go
// has no push on Android: there and without permission the app registers nothing and keeps
// working with its own sync.

const store = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};

async function expoToken(): Promise<string | null> {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
  const projectId = (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)
    ?.projectId;
  if (!projectId || !(await notificationPermission(false))) return null;
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (error) {
    if (__DEV__) console.warn("[push] no token:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** 32 random bytes, base64url (the device's secret; the server keeps only its SHA-256). */
const newSecret = () => base64Url(getRandomBytes(32));

let current: { userId: string; push: PushRegistration } | null = null;

/** The registration for this user (one per signed-in user; null when the app is not set up). */
export function pushFor(userId: string): PushRegistration | null {
  if (current?.userId === userId) return current.push;
  const services = getServices();
  if (!services.ok) return null;
  const { api, apiUrl } = services.value;
  const push = createPushRegistration({
    api,
    store,
    userId,
    platform: Platform.OS === "ios" ? "ios" : "android",
    getToken: expoToken,
    removeDevice: async ({ id, secret }) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(`${apiUrl}/api/v1/push-devices/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: { "x-device-secret": secret },
          signal: controller.signal,
        });
        // 204: gone (or never there); 400: the server will never take it. Retry the rest.
        return response.status === 204 || response.status === 400 ? "done" : "retry";
      } catch {
        return "retry";
      } finally {
        clearTimeout(timer);
      }
    },
    newId: randomUUID,
    newSecret,
  });
  current = { userId, push };
  return push;
}

/** Registers without failing the caller (offline: the next start or token change tries again). */
export function registerPush(userId: string, force = false): void {
  pushFor(userId)
    ?.register({ force })
    .catch((error: unknown) => {
      if (__DEV__)
        console.warn("[push] register failed:", error instanceof Error ? error.message : error);
    });
}

/** The last permission this phone had (SecureStore), to notice one given in the settings. */
const permissionWatch = createPermissionWatch(store, notificationPermissionApi);

/** The permission dialog being shown, if any. */
let asking: Promise<boolean> | null = null;

/**
 * At sign-in and when the profile switch is turned on: asks for the notification permission
 * (Android 13+ POST_NOTIFICATIONS) and, once it is there, registers this phone at once. True
 * when the permission is there.
 */
export function askAndRegisterPush(userId: string): Promise<boolean> {
  // Sign-in and the first start run together: one dialog, one answer for both.
  asking ??= (async () => {
    const granted = await notificationPermission(true);
    await permissionWatch.remember(granted).catch(() => undefined);
    if (__DEV__) console.info(`[push] permission ${granted ? "granted" : "not granted"}`);
    if (granted) registerPush(userId, true);
    return granted;
  })().finally(() => {
    asking = null;
  });
  return asking;
}

/**
 * At start and whenever the app comes back to the foreground: registers this phone, at once and
 * forced when the permission was given since the last look (in the phone's settings). Asks only
 * on a phone where the app never asked before.
 */
export async function syncPushPermission(userId: string): Promise<void> {
  // Signed in before the app asked at sign-in: ask once, here, then never again at start.
  if (!(await permissionWatch.wasAsked().catch(() => true))) {
    await askAndRegisterPush(userId);
    return;
  }
  const { granted, becameGranted } = await permissionWatch
    .check()
    .catch(() => ({ granted: false, becameGranted: false }));
  if (__DEV__ && becameGranted) console.info("[push] permission given since the last look");
  if (granted) registerPush(userId, becameGranted);
}

/** At sign-out: the server forgets this phone (later, if offline). Never blocks the sign-out. */
export async function unregisterPush(userId: string): Promise<void> {
  const push = pushFor(userId);
  current = null;
  await push?.unregister().catch(() => undefined);
}

/** At start without a session: removals that waited since an offline sign-out. */
export function flushPushRemovals(): void {
  void pushFor("")
    ?.flushRemovals()
    .catch(() => undefined);
}
