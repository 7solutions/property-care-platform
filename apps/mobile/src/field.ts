import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { createOfflineRepository, type OfflineRepository } from "../lib/data/offline";
import { createHistoryCache, refreshHistories } from "../lib/offline/history";
import { createMeRefresher } from "../lib/offline/me";
import { createOrderCache } from "../lib/offline/orders";
import { syncOrders } from "../lib/offline/sync";
import { createProfileService, type ProfileService } from "../lib/profile/service";
import { createCommandExecutor } from "../lib/visit/executor";
import { createVisitService, type VisitService } from "../lib/visit/service";
import { createVisitStore } from "../lib/visit/store";
import { deletePhotoFile, uploadPhoto } from "./device";
import { openLocalDb } from "./local-db";
import { publishMe } from "./me";
import { notifyOfficeChanges } from "./notifications";
import { getServices } from "./services";

export type Field = {
  userId: string;
  service: VisitService;
  repository: OfflineRepository;
  /** The own profile and password (decided 2026-12-17). */
  profile: ProfileService;
};

let current: { userId: string; field: Promise<Field> } | null = null;

/**
 * The signed-in technician's visit service and repository, one per user id, shared by the
 * screens (src/visit.tsx) and the background task (src/background.ts), so the two never send
 * the same queue at the same time. Everything local is kept per user id.
 */
export function fieldFor(userId: string): Promise<Field> {
  if (current?.userId === userId) return current.field;
  const field = (async (): Promise<Field> => {
    const services = getServices();
    if (!services.ok) throw new Error(services.error);
    const { api, repository: online } = services.value;
    const db = await openLocalDb();
    const store = createVisitStore(db, userId);
    const cache = createOrderCache(db, userId);
    const history = createHistoryCache(db, userId);
    const profile = createProfileService({
      api,
      store: {
        get: (key) => SecureStore.getItemAsync(key),
        set: (key, value) => SecureStore.setItemAsync(key, value),
        remove: (key) => SecureStore.deleteItemAsync(key),
      },
      userId,
      newKey: randomUUID,
    });
    const saveMe = async (me: Parameters<typeof cache.saveMe>[0]) => {
      await cache.saveMe(me);
      publishMe(me);
    };
    // After each order sync: a profile change made offline, the last visits of open orders,
    // and now and then the profile (the office phone). None of them can fail the sync.
    const refreshMe = createMeRefresher({ fetchMe: () => online.me(), save: saveMe });
    const service = createVisitService({
      store,
      execute: createCommandExecutor({ api, upload: uploadPhoto }),
      deleteFile: deletePhotoFile,
      newId: randomUUID,
      now: () => new Date(),
      pullOrders: async () => {
        const result = await syncOrders({ api, cache, store });
        const changed = await profile.flush().catch(() => null);
        if (changed) await saveMe(changed);
        await refreshHistories({ api, cache, history });
        await refreshMe();
        return result;
      },
      onOrders: (result) => notifyOfficeChanges(result.officeChanges),
    });
    return {
      userId,
      service,
      repository: createOfflineRepository({ online, cache, history }),
      profile,
    };
  })();
  current = { userId, field };
  field.catch(() => {
    if (current?.field === field) current = null;
  });
  return field;
}
