import type { KeyValueStore } from "../profile/service";

// The notification permission for push (Android 13+ POST_NOTIFICATIONS, iOS alerts). The app
// asks at sign-in and when the profile switch is turned on, and registers the phone as soon as
// the permission is there. It also notices a permission given later in the phone's settings
// (at start and whenever the app comes back to the foreground) and registers again then. A
// phone that was never asked (signed in before the app asked) is asked once at start.

export type PermissionState = { granted: boolean; canAskAgain: boolean };

export type PermissionApi = {
  get(): Promise<PermissionState>;
  request(): Promise<PermissionState>;
};

/**
 * Asks unless already granted. canAskAgain is not trusted here: when the user has blocked the
 * app, the system answers at once without a dialog, so asking costs nothing, while a wrong
 * canAskAgain before the first answer would mean the dialog never shows. False on any error.
 */
export async function askPermission(api: PermissionApi): Promise<boolean> {
  try {
    if ((await api.get()).granted) return true;
    return (await api.request()).granted;
  } catch {
    return false;
  }
}

const permissionKey = "push-permission";
const askedKey = "push-permission-asked";

export type PermissionWatch = {
  /**
   * The permission now, and whether it became granted since the last check (also on the first
   * check ever): then the phone must register again at once.
   */
  check(): Promise<{ granted: boolean; becameGranted: boolean }>;
  /** After asking: records the answer, so the next check is quiet, and that this phone was asked. */
  remember(granted: boolean): Promise<void>;
  /** Whether the app has ever asked on this phone. */
  wasAsked(): Promise<boolean>;
};

export function createPermissionWatch(store: KeyValueStore, api: PermissionApi): PermissionWatch {
  async function record(granted: boolean) {
    await store.set(permissionKey, granted ? "granted" : "denied");
  }
  return {
    async check() {
      const granted = await api.get().then(
        (state) => state.granted,
        () => false,
      );
      const before = await store.get(permissionKey);
      await record(granted);
      return { granted, becameGranted: granted && before !== "granted" };
    },
    async remember(granted) {
      await record(granted);
      await store.set(askedKey, "yes");
    },
    wasAsked: async () => (await store.get(askedKey)) === "yes",
  };
}
