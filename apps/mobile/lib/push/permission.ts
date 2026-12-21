import type { KeyValueStore } from "../profile/service";

// The notification permission for push (Android 13+ POST_NOTIFICATIONS, iOS alerts). The app
// asks at sign-in and when the profile switch is turned on, and registers the phone as soon as
// the permission is there. It also notices a permission given later in the phone's settings
// (at start and whenever the app comes back to the foreground) and registers again then.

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

export type PermissionWatch = {
  /**
   * The permission now, and whether it became granted since the last check (also on the first
   * check ever): then the phone must register again at once.
   */
  check(): Promise<{ granted: boolean; becameGranted: boolean }>;
  /** Records a state the caller already knows (after asking), so the next check is quiet. */
  remember(granted: boolean): Promise<void>;
};

export function createPermissionWatch(store: KeyValueStore, api: PermissionApi): PermissionWatch {
  async function remember(granted: boolean) {
    await store.set(permissionKey, granted ? "granted" : "denied");
  }
  return {
    async check() {
      const granted = await api.get().then(
        (state) => state.granted,
        () => false,
      );
      const before = await store.get(permissionKey);
      await remember(granted);
      return { granted, becameGranted: granted && before !== "granted" };
    },
    remember,
  };
}
