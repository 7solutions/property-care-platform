import type { Me } from "@pcp/shared";

/** The profile (with the office phone, "Pozovi kancelariju") is fetched again at most this often. */
export const meRefreshMs = 30 * 60_000;

/**
 * Keeps the saved profile fresh after syncs, so a changed office phone reaches the phone
 * without signing in again. A failed fetch keeps the saved one and is tried at the next sync.
 */
export function createMeRefresher({
  fetchMe,
  save,
  now = () => new Date(),
}: {
  fetchMe: () => Promise<Me>;
  save: (me: Me) => Promise<void>;
  now?: () => Date;
}): () => Promise<void> {
  let last = Number.NEGATIVE_INFINITY;
  return async () => {
    if (now().getTime() - last < meRefreshMs) return;
    try {
      await save(await fetchMe());
      last = now().getTime();
    } catch {
      // kept as it was; the next sync tries again
    }
  };
}
