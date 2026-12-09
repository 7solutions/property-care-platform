import { handle, readBody } from "@/lib/reports/api";
import {
  decideOwnerQuote,
  deviceFrom,
  ownerCaller,
  ownerDecisionBodySchema,
  quoteId,
} from "@/lib/quotes/owner-api";

/** The owner (or a member with the approval right) rejects a sent quote, optionally with a reason. */
export function POST(request: Request, context: RouteContext<"/api/v1/quotes/[id]/reject">) {
  return handle(
    request,
    async (caller) => {
      const id = quoteId((await context.params).id);
      const body = await readBody(request, ownerDecisionBodySchema);
      return decideOwnerQuote(
        caller.supabase,
        id,
        "rejected",
        body.reason?.trim() || null,
        deviceFrom(request),
      );
    },
    ownerCaller,
  );
}
