import { useCallback } from "react";
import { Alert } from "react-native";
import { attemptSave } from "../lib/visit/save";
import { t } from "./services";

/**
 * How screens start a save (decided 2026-12-16): a failure is never an unhandled rejection or
 * silently lost. The technician sees "Promjena nije sačuvana" with "Pokušaj ponovo" (the same
 * save again) or "Odustani" (onCancel, e.g. to show the stored state again).
 */
export function useSave() {
  return useCallback(
    (action: () => Promise<unknown>, onCancel?: () => void): Promise<boolean> =>
      attemptSave(action, (retry, error) => {
        if (__DEV__) console.warn("[save] failed:", error instanceof Error ? error.message : error);
        Alert.alert(t.visit.saveFailed.title, t.visit.saveFailed.message, [
          { text: t.visit.cancel, style: "cancel", onPress: onCancel },
          { text: t.visit.saveFailed.retry, onPress: () => void retry() },
        ]);
      }),
    [],
  );
}

/** For reads a screen shows: a failure keeps what is shown and never becomes a red toast. */
export function quietly<T>(read: Promise<T>, use: (value: T) => void): void {
  read.then(use).catch((error: unknown) => {
    if (__DEV__) console.warn("[read] failed:", error instanceof Error ? error.message : error);
  });
}
