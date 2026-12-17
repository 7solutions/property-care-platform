import { listOpenAlerts, officeCaller } from "@/lib/field/office";
import { handle } from "@/lib/reports/api";

/**
 * Urgent findings not yet taken over (FA-32), newest first: office staff only, read with their
 * own token (RLS). The portal polls it every 30 s until the notifications module exists.
 */
export function GET(request: Request) {
  return handle(
    request,
    async (caller) => ({ alerts: await listOpenAlerts(caller.supabase) }),
    officeCaller,
  );
}
