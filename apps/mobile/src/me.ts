import type { Me } from "@pcp/shared";
import { setLanguageChoice } from "./services";

// The signed-in user's profile as the app last saw it (sign-in, the periodic refresh after a
// sync, a profile change). Whoever receives it applies it: the session shows the name, the
// language follows the user's choice, and the local notices follow the notification setting.

let current: Me | null = null;
const listeners = new Set<(me: Me) => void>();

export function publishMe(me: Me): void {
  current = me;
  setLanguageChoice(me.appLanguage);
  for (const listener of listeners) listener(me);
}

export function subscribeMe(listener: (me: Me) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The user's notification setting (on until a profile says otherwise). */
export function notificationsEnabled(): boolean {
  return current?.pushEnabled ?? true;
}

/** After sign-out nothing of the last user is applied any more. */
export function forgetMe(): void {
  current = null;
}
