import { handle } from "@/lib/reports/api";
import { ReportError } from "@/lib/reports/errors";
import { listOwnerQuotes, ownerCaller, ownerQuoteStatusSchema } from "@/lib/quotes/owner-api";

/**
 * The caller's quotes (owners and members, decided 2026-12-09): sent and decided quotes of their
 * properties, newest first. ?status=sent|approved|rejected|withdrawn filters.
 */
export function GET(request: Request) {
  return handle(
    request,
    async (caller) => {
      const raw = new URL(request.url).searchParams.get("status") ?? undefined;
      const status = ownerQuoteStatusSchema.safeParse(raw);
      if (!status.success) throw new ReportError("invalid", "Unknown status");
      return listOwnerQuotes(caller.supabase, status.data);
    },
    ownerCaller,
  );
}
