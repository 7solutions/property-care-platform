import type { Me } from "@pcp/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { restoreSession } from "../lib/auth/restore";
import { forgetMe, publishMe, subscribeMe } from "./me";
import { askAndRegisterPush, flushPushRemovals, unregisterPush } from "./push";
import { useServices } from "./services";

export type SessionState =
  { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; me: Me | null };

type SessionContextValue = {
  state: SessionState;
  /** Called by the login screen once both steps succeeded. */
  signedIn(me: Me): void;
  /** A newer profile (after a change on the profile screen). */
  setMe(me: Me): void;
  signOut(): Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * The one session store of the app: whether a technician is signed in, and who. Supabase owns
 * the tokens (keychain, refreshed in the foreground); this follows its sign-out events, e.g.
 * when the office removes the technician and the refresh token stops working.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { supabase, repository } = useServices();
  const [state, setState] = useState<SessionState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    void restoreSession(supabase.auth, () => repository.me()).then((restored) => {
      if (!active) return;
      if (restored.status === "signedIn" && restored.me) publishMe(restored.me);
      if (restored.status === "signedOut") flushPushRemovals();
      setState(restored);
    });
    // A profile seen later (refresh after a sync, a change) replaces the one shown.
    const unsubscribe = subscribeMe((me) =>
      setState((current) =>
        current.status === "signedIn" && (current.me === null || current.me.id === me.id)
          ? { status: "signedIn", me }
          : current,
      ),
    );
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") setState({ status: "signedOut" });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
      unsubscribe();
    };
  }, [supabase, repository]);

  const signedIn = useCallback((me: Me) => {
    publishMe(me);
    setState({ status: "signedIn", me });
    // Signed in just now: ask for the notification permission and register the phone for push.
    void askAndRegisterPush(me.id);
  }, []);
  const setMe = useCallback((me: Me) => publishMe(me), []);
  const signOut = useCallback(async () => {
    // The server forgets this phone for push (with the device's secret; offline, later).
    const userId = (await supabase.auth.getSession()).data.session?.user.id;
    if (userId) void unregisterPush(userId);
    // Revokes the refresh token on the server too; offline, the local session is dropped anyway.
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: "local" });
    forgetMe();
    setState({ status: "signedOut" });
  }, [supabase]);

  const value = useMemo(
    () => ({ state, signedIn, setMe, signOut }),
    [state, signedIn, setMe, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}
