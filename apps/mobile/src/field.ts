import { randomUUID } from "expo-crypto";
import { createOfflineRepository, type OfflineRepository } from "../lib/data/offline";
import { createOrderCache } from "../lib/offline/orders";
import { syncOrders } from "../lib/offline/sync";
import { createCommandExecutor } from "../lib/visit/executor";
import { createVisitService, type VisitService } from "../lib/visit/service";
import { createVisitStore } from "../lib/visit/store";
import { deletePhotoFile, uploadPhoto } from "./device";
import { openLocalDb } from "./local-db";
import { notifyOfficeChanges } from "./notifications";
import { getServices } from "./services";

export type Field = { userId: string; service: VisitService; repository: OfflineRepository };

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
    const service = createVisitService({
      store,
      execute: createCommandExecutor({ api, upload: uploadPhoto }),
      deleteFile: deletePhotoFile,
      newId: randomUUID,
      now: () => new Date(),
      pullOrders: () => syncOrders({ api, cache, store }),
      onOrders: (result) => notifyOfficeChanges(result.officeChanges),
    });
    return { userId, service, repository: createOfflineRepository({ online, cache }) };
  })();
  current = { userId, field };
  field.catch(() => {
    if (current?.field === field) current = null;
  });
  return field;
}
