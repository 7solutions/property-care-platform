import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { localNotices, officeChangeNotice } from "../lib/offline/notice";
import { askPermission, type PermissionApi } from "../lib/push/permission";
import type { OfficeChange } from "../lib/offline/sync";
import { notificationsEnabled } from "./me";
import { t } from "./services";

/** Android notification channel of the order notices (the user can mute it in settings). */
const channelId = "orders";

// A notice that arrives while the app is open is shown as well (banner and list, no sound).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** The phone's notification permission (POST_NOTIFICATIONS on Android 13+). */
export const notificationPermissionApi: PermissionApi = {
  get: () => Notifications.getPermissionsAsync(),
  request: () => Notifications.requestPermissionsAsync(),
};

/**
 * The Android channel of the order notices. It must exist before the permission is asked:
 * Android 13+ shows the dialog only for an app with a channel. Errors are ignored (no
 * notifications on this device or in this client).
 */
export async function prepareNotificationChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync(channelId, {
      name: t.notifications.channel,
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  } catch {
    // no notifications on this device or in this client
  }
}

/**
 * Whether the phone lets the app show notifications; with `ask`, asks first (the channel is
 * made before). False: refused or blocked in the phone's settings (the profile links there).
 */
export async function notificationPermission(ask: boolean): Promise<boolean> {
  if (!ask) {
    try {
      return (await Notifications.getPermissionsAsync()).granted;
    } catch {
      return false;
    }
  }
  await prepareNotificationChannel();
  return askPermission(notificationPermissionApi);
}

/**
 * "Kancelarija je promijenila nalog: …", one local notification per order whose description or
 * priority the office changed. A new time window comes as push from the server (decided
 * 2026-12-17), so it is not noticed twice; it still shows in the order's banner.
 */
export async function notifyOfficeChanges(changes: readonly OfficeChange[]): Promise<void> {
  // The user's setting (profile) turns the notices off too, not only push.
  const local = localNotices(changes);
  if (local.length === 0 || !notificationsEnabled()) return;
  try {
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    for (const change of local) {
      const notice = officeChangeNotice(change, t);
      await Notifications.scheduleNotificationAsync({
        content: { title: notice.title, body: notice.body, data: { orderId: change.orderId } },
        trigger: Platform.OS === "android" ? { channelId } : null,
      });
    }
  } catch {
    // a notice that cannot be shown must not stop the sync
  }
}
