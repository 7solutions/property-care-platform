import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  syncResponseSchema,
  type FieldOrderDetail,
  type SyncQuery,
  type SyncResponse,
} from "@pcp/shared";
import { ReportError } from "@/lib/reports/errors";
import { getFieldOrder } from "./api";

// GET /api/v1/sync (field app PR 3a, docs/fsd.md §7, §9). With the caller's own token, like
// the rest of the field API: RLS shows a technician only their assigned orders, and the details
// are those of GET /work-orders/{id} (no access details). `assigned` is the full truth: an order
// the app holds that is not in it was reassigned, cancelled or closed; `cancelled` tells which
// held orders were cancelled while still the caller's (public.field_cancelled_orders), the only
// case in which the app may offer to discard its local data.

/** About how many changed orders one answer details (a group changed at once stays whole). */
export const syncChangedLimit = 20;
/** The most assigned orders listed; a technician has far fewer. */
export const syncAssignedLimit = 500;
/** The cursor lies this far before now, so a change being saved meanwhile is not missed. */
const cursorLagMs = 60_000;

type Detail = (supabase: SupabaseClient, id: string) => Promise<FieldOrderDetail>;

function syncDbError(context: string, error: { code?: string | null; message: string }) {
  console.error(context, error.code ?? "", error.message);
  return new ReportError("unavailable", "The service is unavailable");
}

export async function getSync(
  supabase: SupabaseClient,
  userId: string,
  query: SyncQuery,
  options: { now?: Date; detail?: Detail } = {},
): Promise<SyncResponse> {
  const now = options.now ?? new Date();
  const detail = options.detail ?? getFieldOrder;
  const [assigned, cancelled] = await Promise.all([
    supabase
      .from("work_order")
      .select("id, updated_at")
      .eq("technician_id", userId)
      .is("deleted_at", null)
      .in("status", ["scheduled", "in_progress", "completed"])
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(syncAssignedLimit),
    query.held.length === 0
      ? Promise.resolve({ data: [] as string[], error: null })
      : supabase.rpc("field_cancelled_orders", { p_ids: query.held }),
  ]);
  if (assigned.error) throw syncDbError("Sync orders failed", assigned.error);
  if (cancelled.error) throw syncDbError("Sync cancelled orders failed", cancelled.error);

  const versions = ((assigned.data ?? []) as { id: string; updated_at: string }[]).map((row) => ({
    id: row.id,
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
  const since = query.since === null ? null : Date.parse(query.since);
  const changedVersions = versions.filter((v) => since === null || Date.parse(v.updatedAt) > since);
  // A page ends after the limit, but never inside a group of orders changed at the same instant:
  // the next page starts after that instant.
  let end = Math.min(changedVersions.length, syncChangedLimit);
  while (
    end > 0 &&
    end < changedVersions.length &&
    changedVersions[end]!.updatedAt === changedVersions[end - 1]!.updatedAt
  ) {
    end += 1;
  }
  const page = changedVersions.slice(0, end);
  const more = end < changedVersions.length;

  const details = await Promise.all(
    page.map(async (v) => {
      try {
        return await detail(supabase, v.id);
      } catch (error) {
        // Reassigned or closed between the list and its detail: `assigned` of the next sync says so.
        if (error instanceof ReportError && error.code === "not_found") return null;
        throw error;
      }
    }),
  );

  return syncResponseSchema.parse({
    cursor: more ? page.at(-1)!.updatedAt : new Date(now.getTime() - cursorLagMs).toISOString(),
    assigned: versions,
    changed: details.filter((d): d is FieldOrderDetail => d !== null),
    more,
    cancelled: (cancelled.data ?? []) as string[],
  });
}
