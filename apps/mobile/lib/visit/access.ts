// Access details (key location, door and alarm codes, neighbour) are fetched on request, each
// read audited on the server, and kept in the screen's memory only, never on disk (decided
// 2026-12-09). Field app PR 4 (decided 2026-12-15) limits how long they stay shown: 10 minutes,
// until the app leaves the front, or until the order is no longer open. Signing out unmounts
// the screens, which drops them too.

export const accessVisibleMs = 10 * 60_000;

export type AccessHideReason = "expired" | "background" | "closed";

const openStatuses: ReadonlySet<string> = new Set(["scheduled", "in_progress"]);

/** Why shown access details must be hidden now, or null while they may stay. */
export function accessHideReason({
  shownAt,
  now,
  appState,
  status,
}: {
  shownAt: number;
  now: number;
  /** React Native's AppState ("active", "background", "inactive", …). */
  appState: string | null | undefined;
  status: string;
}): AccessHideReason | null {
  if (!openStatuses.has(status)) return "closed";
  if (appState === "background" || appState === "inactive") return "background";
  if (now - shownAt >= accessVisibleMs) return "expired";
  return null;
}

/** How long shown details may stay, for the timer. */
export function accessTimeLeftMs(shownAt: number, now: number): number {
  return Math.max(0, accessVisibleMs - (now - shownAt));
}
