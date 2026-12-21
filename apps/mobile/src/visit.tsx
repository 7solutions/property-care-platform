import * as Network from "expo-network";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Command, Unsent, VisitDraft } from "../lib/visit/store";
import { registerBackgroundSync } from "./background";
import { fieldFor, type Field } from "./field";
import { quietly } from "./save";
import { isPushMessage, noticeTarget } from "../lib/push/notice";
import { prepareNotificationChannel } from "./notifications";
import { registerPush, syncPushPermission } from "./push";
import { useServices } from "./services";

const VisitContext = createContext<Field | null>(null);

/** How often the timer looks at the queue while the app is open. */
const checkEveryMs = 30_000;
/** How often the orders are brought up to date while the app is open and nothing waits. */
const ordersEveryMs = 5 * 60_000;

/**
 * The signed-in technician's visit service and repository (src/field.ts). Drafts, commands and
 * the copy of the orders are kept per user id, so another technician signing in on the same
 * phone never sees or sends them. A sync sends the queue and brings the orders up to date: at
 * start, when the app comes back, when the connection returns (expo-network), after every
 * change, every 30 s while something waits (honouring the wait after a failed try), every
 * 5 min otherwise, and in the background (src/background.ts).
 */
export function VisitProvider({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback: ReactNode;
}) {
  const { supabase } = useServices();
  const [value, setValue] = useState<Field | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user.id;
      if (!userId || !active) return;
      const field = await fieldFor(userId);
      if (active) setValue(field);
      // Registers when the permission is there (asked at sign-in, on the profile, and here only
      // on a phone where the app never asked).
      void prepareNotificationChannel().then(() => syncPushPermission(userId));
      void registerBackgroundSync();
    })();
    return () => {
      active = false;
    };
  }, [supabase]);

  useEffect(() => {
    if (!value) return;
    const { service } = value;
    void service.sync();
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void service.sync();
      // Back from the phone's settings with notifications allowed: register at once.
      void syncPushPermission(value.userId);
    });
    // Back online: send at once, without waiting for the timer.
    let online: boolean | null = null;
    const network = Network.addNetworkStateListener((state) => {
      const now = state.isConnected === true && state.isInternetReachable !== false;
      if (now && online === false) void service.sync();
      online = now;
    });
    let lastOrders = Date.now();
    const timer = setInterval(() => {
      if (AppState.currentState !== "active") return;
      quietly(service.unsent(), (unsent) => {
        if (unsent.pending > 0 || Date.now() - lastOrders >= ordersEveryMs) {
          lastOrders = Date.now();
          void service.sync({ force: false });
        }
      });
    }, checkEveryMs);
    // A tapped notice opens its order, or the list for an order taken away or cancelled.
    const tapped = Notifications.addNotificationResponseReceivedListener((response) => {
      const target = noticeTarget(response.notification.request.content.data);
      if (target?.screen === "order") {
        router.push({ pathname: "/orders/[id]", params: { id: target.orderId } });
      } else if (target?.screen === "list") {
        router.push("/");
      }
    });
    // A push message while the app is open: the orders are brought up to date at once.
    const received = Notifications.addNotificationReceivedListener((notification) => {
      if (isPushMessage(notification.request.content.data)) void service.sync();
    });
    // Expo's token can change (reinstall, restore): register the new one.
    const tokenChanged = Notifications.addPushTokenListener(() => registerPush(value.userId));
    return () => {
      appState.remove();
      network.remove();
      tapped.remove();
      received.remove();
      tokenChanged.remove();
      clearInterval(timer);
    };
  }, [value]);

  if (!value) return <>{fallback}</>;
  return <VisitContext.Provider value={value}>{children}</VisitContext.Provider>;
}

export function useVisitService(): Field {
  const value = useContext(VisitContext);
  if (!value) throw new Error("useVisitService outside VisitProvider");
  return value;
}

export type VisitView = {
  draft: VisitDraft | null;
  commands: Command[];
  unsent: Unsent;
  loading: boolean;
  reload: () => void;
};

/** The order's draft and its commands, read again after every change and every sync. */
export function useVisit(orderId: string): VisitView {
  const { service } = useVisitService();
  const [view, setView] = useState<Omit<VisitView, "reload">>({
    draft: null,
    commands: [],
    unsent: { pending: 0, failed: 0 },
    loading: true,
  });

  const reload = useCallback(() => {
    quietly(
      Promise.all([service.get(orderId), service.commands(orderId), service.unsent(orderId)]),
      ([draft, commands, unsent]) => setView({ draft, commands, unsent, loading: false }),
    );
  }, [service, orderId]);

  useEffect(() => {
    reload();
    return service.subscribe(reload);
  }, [service, reload]);

  return { ...view, reload };
}

/** Everything not sent yet, for all of the technician's orders (sign-out guard). */
export function useUnsent(): Unsent {
  const { service } = useVisitService();
  const [unsent, setUnsent] = useState<Unsent>({ pending: 0, failed: 0 });
  useEffect(() => {
    const read = () => quietly(service.unsent(), setUnsent);
    read();
    return service.subscribe(read);
  }, [service]);
  return unsent;
}
