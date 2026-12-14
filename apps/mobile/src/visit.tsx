import { randomUUID } from "expo-crypto";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { createCommandExecutor } from "../lib/visit/executor";
import { createVisitService, type VisitService } from "../lib/visit/service";
import { createVisitStore, type Command, type Unsent, type VisitDraft } from "../lib/visit/store";
import { deletePhotoFile, uploadPhoto } from "./device";
import { openLocalDb } from "./local-db";
import { useServices } from "./services";

type VisitContextValue = { service: VisitService; userId: string };

const VisitContext = createContext<VisitContextValue | null>(null);

/** How often the queue is tried again while something is waiting and the app is open. */
const retryEveryMs = 30_000;

/**
 * The visit service of the signed-in technician (field app PR 2). Drafts and commands are kept
 * per user id, so another technician signing in on the same phone never sees or sends them.
 * The queue is sent while the app is in the foreground: at start, when the app comes back, after
 * every change and every 30 s while something waits. PR 3 adds sending in the background.
 */
export function VisitProvider({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback: ReactNode;
}) {
  const { supabase, api } = useServices();
  const [value, setValue] = useState<VisitContextValue | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user.id;
      if (!userId || !active) return;
      const store = createVisitStore(await openLocalDb(), userId);
      const service = createVisitService({
        store,
        execute: createCommandExecutor({ api, upload: uploadPhoto }),
        deleteFile: deletePhotoFile,
        newId: randomUUID,
        now: () => new Date(),
      });
      if (active) setValue({ service, userId });
    })();
    return () => {
      active = false;
    };
  }, [supabase, api]);

  useEffect(() => {
    if (!value) return;
    const { service } = value;
    void service.sync();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void service.sync();
    });
    const timer = setInterval(() => {
      if (AppState.currentState !== "active") return;
      void service.unsent().then((unsent) => {
        if (unsent.pending > 0) void service.sync();
      });
    }, retryEveryMs);
    return () => {
      appState.remove();
      clearInterval(timer);
    };
  }, [value]);

  if (!value) return <>{fallback}</>;
  return <VisitContext.Provider value={value}>{children}</VisitContext.Provider>;
}

export function useVisitService(): VisitContextValue {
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
    void Promise.all([
      service.get(orderId),
      service.commands(orderId),
      service.unsent(orderId),
    ]).then(([draft, commands, unsent]) => setView({ draft, commands, unsent, loading: false }));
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
    const read = () => void service.unsent().then(setUnsent);
    read();
    return service.subscribe(read);
  }, [service]);
  return unsent;
}
