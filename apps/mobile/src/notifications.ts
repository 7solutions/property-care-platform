import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { officeChangeNotice } from "../lib/offline/notice";
import type { OfficeChange } from "../lib/offline/sync";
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

/**
 * Once after sign-in: the Android channel first (Android 13 asks for the permission only once
 * a channel exists), then the permission. Refused or unavailable: the banner on the order
 * detail still tells the technician.
 */
export async function prepareNotifications(): Promise<void> {
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(channelId, {
        name: t.notifications.channel,
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    const current = await Notifications.getPermissionsAsync();
    if (!current.granted && current.canAskAgain) await Notifications.requestPermissionsAsync();
  } catch {
    // no notifications on this device or in this client
  }
}

/** "Kancelarija je promijenila nalog: …", one local notification per changed order. */
export async function notifyOfficeChanges(changes: readonly OfficeChange[]): Promise<void> {
  if (changes.length === 0) return;
  try {
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    for (const change of changes) {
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

/** The order a tapped notice is about (null: not one of ours). */
export function orderOfNotice(response: Notifications.NotificationResponse): string | null {
  const orderId = response.notification.request.content.data?.orderId;
  return typeof orderId === "string" ? orderId : null;
}
