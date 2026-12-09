import { handle, readBody } from "@/lib/reports/api";
import {
  decideOwnerQuote,
  deviceFrom,
  ownerCaller,
  ownerDecisionBodySchema,
  quoteId,
} from "@/lib/quotes/owner-api";

/**
 * The owner (or a member with the approval right) approves a sent quote. The device comes from
 * the X-Device header. Repeating it returns the quote; Idempotency-Key is accepted.
 */
export function POST(request: Request, context: RouteContext<"/api/v1/quotes/[id]/approve">) {
  return handle(
    request,
    async (caller) => {
      const id = quoteId((await context.params).id);
      await readBody(request, ownerDecisionBodySchema);
      return decideOwnerQuote(caller.supabase, id, "approved", null, deviceFrom(request));
    },
    ownerCaller,
  );
}
