import { syncBatchSchema, syncQuerySchema } from "@pcp/shared";
import { fieldCaller } from "@/lib/field/api";
import { getSync } from "@/lib/field/sync";
import { callerFrom, handle, readBody } from "@/lib/reports/api";
import { runBatch } from "@/lib/reports/commands";
import { ReportError } from "@/lib/reports/errors";

/**
 * The field app's offline sync (field app PR 3a, docs/fsd.md §7, §9).
 *
 * GET ?since=<cursor>&held=<id,id,…>: every assigned order's version, the details of those
 * changed since the cursor (no access details), and which held orders were cancelled.
 */
export function GET(request: Request) {
  return handle(
    request,
    async (caller) => {
      const params = new URL(request.url).searchParams;
      const query = syncQuerySchema.safeParse({
        since: params.get("since") ?? undefined,
        held: params.get("held") ?? undefined,
      });
      if (!query.success) throw new ReportError("invalid", "Invalid sync query");
      return getSync(caller.supabase, caller.session.userId, query.data);
    },
    fieldCaller,
  );
}

/**
 * POST { commands: [{ id, type, workOrderId, photoId?, body }] }: report writes in order, each
 * run by the same code as its single endpoint (lib/reports/commands.ts) with `id` as its
 * Idempotency-Key, and answered as that endpoint would answer: { results: [{ id, status, body }] }.
 */
export function POST(request: Request) {
  return handle(
    request,
    async (caller) => runBatch(caller, await readBody(request, syncBatchSchema)),
    callerFrom,
  );
}
