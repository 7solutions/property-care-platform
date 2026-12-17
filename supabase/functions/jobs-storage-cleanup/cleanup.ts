// The Storage cleanup job (decided 2026-12-17, migration 0033). Runs in the Supabase Edge
// Function next to this file, started by pg_cron through pg_net; the logic is here, without
// imports, so the repo's tests (packages/db/test/storage-cleanup-function.test.ts) run it with
// Node. Objects are removed only through the Storage API; the database picks the candidates
// (public.storage_cleanup_candidates) and records each tenant's run in job_run.

export type Candidate = { bucket: string; path: string; photo_id: string | null };

export type CleanupOptions = {
  /** Most objects per tenant and run (the database caps it at 1000). */
  limit: number;
  /** Only a database marked as development accepts ages below a day and 7 days. */
  orphanAgeSeconds: number;
  deletedAgeSeconds: number;
};

export const defaultOptions: CleanupOptions = {
  limit: 500,
  orphanAgeSeconds: 24 * 60 * 60,
  deletedAgeSeconds: 7 * 24 * 60 * 60,
};

/** The database and Storage calls the job makes (supabase-js in the function, fakes in tests). */
export type CleanupApi = {
  begin(): Promise<{ run_id: string; tenant_id: string }[]>;
  candidates(runId: string, options: CleanupOptions): Promise<Candidate[]>;
  /** Removes the objects; throws when the Storage API refuses. Missing objects are no error. */
  remove(bucket: string, paths: string[]): Promise<void>;
  finish(
    runId: string,
    removed: string[],
    counts: Record<string, number>,
    error: string | null,
  ): Promise<void>;
};

export type RunSummary = {
  tenantId: string;
  removed: number;
  failed: number;
  error: string | null;
};

/** The Storage API removes at most this many objects per call. */
export const removeBatch = 100;

const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 500);

/**
 * One cleanup: for every tenant whose cleanup is not running already, removes the candidates
 * bucket by bucket in batches and records the run. A failed batch leaves its objects as
 * candidates for the next run and marks the run failed with the first error; the other
 * batches and tenants still go ahead.
 */
export async function runStorageCleanup(
  api: CleanupApi,
  options: CleanupOptions = defaultOptions,
): Promise<RunSummary[]> {
  const summaries: RunSummary[] = [];
  for (const run of await api.begin()) {
    const removed: string[] = [];
    let failed = 0;
    let firstError: string | null = null;
    try {
      const candidates = await api.candidates(run.run_id, options);
      const buckets = new Map<string, string[]>();
      for (const candidate of candidates) {
        buckets.set(candidate.bucket, [...(buckets.get(candidate.bucket) ?? []), candidate.path]);
      }
      for (const [bucket, paths] of buckets) {
        for (let start = 0; start < paths.length; start += removeBatch) {
          const batch = paths.slice(start, start + removeBatch);
          try {
            await api.remove(bucket, batch);
            removed.push(...batch);
          } catch (error) {
            failed += batch.length;
            firstError ??= `Storage API: ${message(error)}`;
          }
        }
      }
    } catch (error) {
      firstError ??= message(error);
    }
    try {
      await api.finish(run.run_id, removed, { removed: removed.length, failed }, firstError);
    } catch (error) {
      // The run stays "running" and counts as abandoned after an hour; the next run retries.
      firstError ??= `finish: ${message(error)}`;
    }
    summaries.push({ tenantId: run.tenant_id, removed: removed.length, failed, error: firstError });
  }
  return summaries;
}

/** Ages and limit from the request body; anything missing or invalid keeps the default. */
export function parseOptions(body: unknown): CleanupOptions {
  const source = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const pick = (key: keyof CleanupOptions, min: number) => {
    const value = source[key];
    return typeof value === "number" && Number.isInteger(value) && value >= min
      ? value
      : defaultOptions[key];
  };
  return {
    limit: Math.min(pick("limit", 1), 1000),
    orphanAgeSeconds: pick("orphanAgeSeconds", 0),
    deletedAgeSeconds: pick("deletedAgeSeconds", 0),
  };
}

/** The caller's secret against the function's, in constant time. No secret set: refused. */
export function authorized(given: string | null, expected: string | undefined): boolean {
  if (!expected || !given) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i += 1) difference |= (a[i] ?? 0) ^ b[i]!;
  return difference === 0;
}
