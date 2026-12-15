import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { fieldFor } from "./field";
import { getServices } from "./services";

/** Sends the queue and brings the orders up to date while the app is in the background. */
const fieldSyncTask = "field-sync";

// Defined in global scope (imported by the root layout), as expo-task-manager requires.
TaskManager.defineTask(fieldSyncTask, async () => {
  try {
    const services = getServices();
    if (!services.ok) return BackgroundTask.BackgroundTaskResult.Failed;
    const { data } = await services.value.supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId) return BackgroundTask.BackgroundTaskResult.Success;
    const { service } = await fieldFor(userId);
    const outcome = await service.sync();
    return outcome.stopped === "unauthorized"
      ? BackgroundTask.BackgroundTaskResult.Failed
      : BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/**
 * After sign-in: lets the system run the sync now and then (Android at most every 15 min, iOS
 * when it decides). Where background tasks are restricted or unavailable it does nothing; the
 * app still sends in the foreground and when the connection returns.
 */
export async function registerBackgroundSync(): Promise<void> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(fieldSyncTask)) return;
    await BackgroundTask.registerTaskAsync(fieldSyncTask, { minimumInterval: 15 });
  } catch {
    // not available in this client
  }
}
