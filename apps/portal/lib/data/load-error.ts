/**
 * A list the page needs could not be read. Thrown instead of returning an empty list, so the page
 * shows the localised error screen (app/error.tsx) and never an empty select or table that looks
 * like "there is nothing" (decided 2026-12-08). The database message stays in the server log; the
 * browser gets only Next's error digest.
 */
export class DataLoadError extends Error {
  override name = "DataLoadError";
}

/** Logs the failed lookup on the server and throws a DataLoadError. */
export function loadFailed(what: string, error: { message: string; code?: string }): never {
  console.error(`${what} failed`, error.code ?? "", error.message);
  throw new DataLoadError(`${what} failed`);
}
