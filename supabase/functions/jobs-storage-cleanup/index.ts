// Supabase Edge Function (Deno): the daily Storage cleanup (decided 2026-12-17, migration 0033).
// pg_cron calls app.request_storage_cleanup(), which posts here through pg_net with the secret
// from Vault (x-pcp-jobs-secret). Deployed without JWT verification (supabase/config.toml): the
// secret is the check. Deploy and secrets: docs/runbook.md, "Scheduled jobs".
import { createClient } from "npm:@supabase/supabase-js@2";
import { authorized, parseOptions, runStorageCleanup, type CleanupApi } from "./cleanup.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  if (!authorized(request.headers.get("x-pcp-jobs-secret"), Deno.env.get("PCP_JOBS_SECRET"))) {
    return new Response("Unauthorized", { status: 401 });
  }
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return new Response("Not configured", { status: 500 });
  }
  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const api: CleanupApi = {
    async begin() {
      const { data, error } = await supabase.rpc("storage_cleanup_begin");
      if (error) throw new Error(error.message);
      return (data ?? []) as { run_id: string; tenant_id: string }[];
    },
    async candidates(runId, options) {
      const { data, error } = await supabase.rpc("storage_cleanup_candidates", {
        p_run: runId,
        p_limit: options.limit,
        p_orphan_age: `${options.orphanAgeSeconds} seconds`,
        p_deleted_age: `${options.deletedAgeSeconds} seconds`,
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as { bucket: string; path: string; photo_id: string | null }[];
    },
    async remove(bucket, paths) {
      const { error } = await supabase.storage.from(bucket).remove(paths);
      if (error) throw new Error(error.message);
    },
    async finish(runId, removed, counts, error) {
      const result = await supabase.rpc("storage_cleanup_finish", {
        p_run: runId,
        p_removed: removed,
        p_counts: counts,
        p_error: error,
      });
      if (result.error) throw new Error(result.error.message);
    },
  };

  const options = parseOptions(await request.json().catch(() => ({})));
  const runs = await runStorageCleanup(api, options);
  return Response.json({ runs });
});
