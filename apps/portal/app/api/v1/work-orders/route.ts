import { fieldListQuerySchema, localDate } from "@pcp/shared";
import { fieldCaller, listFieldOrders } from "@/lib/field/api";
import { handle } from "@/lib/reports/api";
import { ReportError } from "@/lib/reports/errors";

/**
 * "Moji nalozi" (FA-01, decided 2026-12-09): the caller's assigned orders whose window starts
 * on the local dates ?from=&to= (YYYY-MM-DD, both included; default today and the next 7 days,
 * at most 31 days), plus every order in progress and every scheduled one from before today (overdue).
 */
export function GET(request: Request) {
  return handle(
    request,
    async (caller) => {
      const params = new URL(request.url).searchParams;
      const today = localDate(new Date());
      const query = fieldListQuerySchema(today).safeParse({
        from: params.get("from") ?? undefined,
        to: params.get("to") ?? undefined,
      });
      if (!query.success) throw new ReportError("invalid", "Invalid date range");
      return listFieldOrders(caller.supabase, caller.session.userId, query.data, today);
    },
    fieldCaller,
  );
}
