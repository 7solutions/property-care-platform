/**
 * Runs a save a screen started (an answer, a reading, a photo, submit…) so that it never becomes
 * an unhandled promise rejection: a failure goes to `onFailed` with a retry that runs the same
 * save again. The visit store writes a change and its command in one transaction, so a failed
 * save stored nothing and repeating it is safe. Resolves true when the save was stored.
 */
export function attemptSave(
  action: () => Promise<unknown>,
  onFailed: (retry: () => Promise<boolean>, error: unknown) => void,
): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (error) {
      onFailed(run, error);
      return false;
    }
  };
  return run();
}
