// Supabase Edge Function (Deno): push messages to the field app (decided 2026-12-17, migration
// 0035). pg_cron calls app.request_push_send('send') every 30 seconds when messages are due and
// app.request_push_send('receipts') every 15 minutes; both post here through pg_net with the
// jobs' secret from Vault (x-pcp-jobs-secret). Deployed without JWT verification (supabase/
// config.toml): the secret is the check. EXPO_ACCESS_TOKEN (a function secret) is sent to Expo
// when set. Deploy and secrets: docs/runbook.md, "Push notifications".
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  authorized,
  createExpoClient,
  parseMode,
  runReceipts,
  runSend,
  type Claimed,
  type PushApi,
  type PushTexts,
} from "./send.ts";
import texts from "./texts.json" with { type: "json" };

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
  const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw new Error(`${name}: ${error.message}`);
    return data as T;
  };
  const api: PushApi = {
    claim: async (limit) => (await rpc<Claimed[] | null>("push_claim", { p_limit: limit })) ?? [],
    record: async (results) => void (await rpc("push_record", { p_results: results })),
    receiptsDue: async (limit) =>
      (await rpc<{ ticket_id: string; device_id: string }[] | null>("push_receipts_due", {
        p_limit: limit,
      })) ?? [],
    receiptsRecord: async (results) =>
      void (await rpc("push_receipts_record", { p_results: results })),
  };
  const expo = createExpoClient(fetch, Deno.env.get("EXPO_ACCESS_TOKEN"));

  const mode = parseMode(await request.json().catch(() => ({})));
  try {
    const summary =
      mode === "receipts"
        ? await runReceipts(api, expo)
        : await runSend(api, expo, texts as PushTexts);
    return Response.json({ mode, ...summary });
  } catch (error) {
    // Claimed messages left "sending" are claimed again after 5 minutes.
    console.error("push-send failed", error instanceof Error ? error.message : error);
    return Response.json({ mode, error: "failed" }, { status: 500 });
  }
});
