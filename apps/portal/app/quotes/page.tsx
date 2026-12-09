import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney, quoteReminderState } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { getMessages } from "@/lib/i18n";
import { listQuotes, quoteListFilters, type QuoteListFilter } from "@/lib/quotes/data";
import { quoteStatusTone, reminderTone } from "@/lib/quotes/display";
import { cn } from "@/lib/utils";

const t = getMessages();
const q = t.quotes;

export const metadata: Metadata = { title: `${q.title} · ${t.app.name}` };

/**
 * "Ponude": the office's list of quotes (decided 2026-12-09). Open quotes by default, waiting
 * ones by deadline first, with the reminder state (24 h before the deadline, then overdue) until
 * notifications exist. Quotes never expire.
 */
export default async function QuotesPage(props: PageProps<"/quotes">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "quote.prepare")) {
    return <NoAccess session={session} body={q.errors.notAllowed} />;
  }
  const raw = (await props.searchParams).status;
  const filter: QuoteListFilter = quoteListFilters.includes(raw as QuoteListFilter)
    ? (raw as QuoteListFilter)
    : "open";
  const rows = await listQuotes(filter);
  const now = new Date();

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={q.title} detail={q.subtitle} />

        <nav aria-label={q.filterLabel} className="flex flex-wrap gap-2">
          {quoteListFilters.map((option) => (
            <Link
              key={option}
              href={option === "open" ? "/quotes" : `/quotes?status=${option}`}
              aria-current={option === filter ? "page" : undefined}
              className={cn(buttonVariants({ variant: option === filter ? "primary" : "ghost" }))}
            >
              {q.filter[option]}
            </Link>
          ))}
        </nav>
        <p className="text-body-sm text-ink-muted">{q.reminderNote}</p>

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {rows.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{q.empty}</p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  {(["property", "workOrder", "total", "status", "sent", "deadline"] as const).map(
                    (column) => (
                      <th key={column} scope="col" className="px-5 py-3 font-medium">
                        {q.columns[column]}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const reminder = quoteReminderState(row, now);
                  return (
                    <tr
                      key={row.id}
                      className={cn(
                        "border-b border-line last:border-b-0",
                        reminder === "overdue" && "bg-danger-soft",
                        reminder === "reminder_due" && "bg-warning-soft",
                      )}
                    >
                      <td className="px-5 py-3">
                        <Link
                          href={`/work-orders/${row.workOrderId}`}
                          className="text-label text-ink hover:text-brand"
                        >
                          {row.propertyName ?? "–"}
                        </Link>
                        {row.customerName ? (
                          <span className="block text-ink-muted">{row.customerName}</span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3 text-ink-secondary">
                        {row.workOrderType ? t.workOrders.type[row.workOrderType] : "–"}
                      </td>
                      <td className="px-5 py-3 text-ink tabular-nums">
                        {formatMoney(row.totalCents, row.currency)}
                      </td>
                      <td className="px-5 py-3">
                        <span className="flex flex-wrap gap-1">
                          <StatusPill tone={quoteStatusTone[row.status]}>
                            {q.status[row.status]}
                          </StatusPill>
                          {reminder !== "none" ? (
                            <StatusPill tone={reminderTone[reminder]}>
                              {q.reminder[reminder]}
                            </StatusPill>
                          ) : null}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-ink-secondary tabular-nums">
                        {row.sentAt ? formatDateTime(row.sentAt) : "–"}
                      </td>
                      <td className="px-5 py-3 text-ink-secondary tabular-nums">
                        {row.deadlineAt ? formatDateTime(row.deadlineAt) : "–"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </AppShell>
  );
}
