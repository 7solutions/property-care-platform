import { handle } from "@/lib/reports/api";
import { getOwnerQuote, ownerCaller, quoteId } from "@/lib/quotes/owner-api";

/** One quote: lines (without the internal cost price), the decision and its evidence links. */
export function GET(request: Request, context: RouteContext<"/api/v1/quotes/[id]">) {
  return handle(
    request,
    async (caller) => getOwnerQuote(caller.supabase, quoteId((await context.params).id)),
    ownerCaller,
  );
}
