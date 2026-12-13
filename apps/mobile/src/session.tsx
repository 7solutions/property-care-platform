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
import { useServices } from "./services";

export type SessionState =
  { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; me: Me | null };

type SessionContextValue = {
  state: SessionState;
  /** Called by the login screen once both steps succeeded. */
  signedIn(me: Me): void;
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
      if (active) setState(restored);
    });
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") setState({ status: "signedOut" });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [supabase, repository]);

  const signedIn = useCallback((me: Me) => setState({ status: "signedIn", me }), []);
  const signOut = useCallback(async () => {
    // Revokes the refresh token on the server too; offline, the local session is dropped anyway.
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: "local" });
    setState({ status: "signedOut" });
  }, [supabase]);

  const value = useMemo(() => ({ state, signedIn, signOut }), [state, signedIn, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}
