import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney } from "@pcp/shared";
import { formatDate, formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import { jobsNeedingAttention, listVisitsAfterContractEnd, loadJobOverview } from "@/lib/jobs/data";
import { listUnansweredQuotes } from "@/lib/quotes/data";
import { monthLabel } from "@/lib/schedule/labels";
import { createClient } from "@/lib/supabase/server";

// Dashboard sections of the scheduled jobs (decided 2026-12-17). Server components: they read
// once per page view. Each is shown only when it has something to say.

const t = getMessages();
const d = t.dashboard;

function Section({
  title,
  description,
  tone,
  children,
}: {
  title: string;
  description?: string;
  tone: "danger" | "warning";
  children: ReactNode;
}) {
  return (
    <section
      className={
        tone === "danger"
          ? "flex flex-col gap-3 rounded-lg border border-danger bg-danger-soft p-5 text-danger-ink"
          : "flex flex-col gap-3 rounded-lg border border-warning-line bg-warning-soft p-5 text-ink"
      }
    >
      <h2 className="text-heading-sm">{title}</h2>
      {description ? <p className="text-body-sm">{description}</p> : null}
      {children}
    </section>
  );
}

const loadError = (text: string) => (
  <p role="status" className="rounded-lg bg-surface-raised p-5 text-body-sm text-warning">
    {text}
  </p>
);

/** "Ponude bez odgovora": the owner's deadline passed (the job's dispatcher alert). Office. */
export async function UnansweredQuotes() {
  let quotes;
  try {
    quotes = await listUnansweredQuotes();
  } catch {
    return loadError(d.unansweredQuotes.error);
  }
  if (quotes.length === 0) return null;
  return (
    <Section
      title={d.unansweredQuotes.title}
      description={d.unansweredQuotes.description}
      tone="danger"
    >
      <ul className="flex flex-col gap-2">
        {quotes.map((quote) => (
          <li key={quote.id} className="flex flex-wrap items-baseline gap-x-3 text-body-sm">
            <Link
              href={`/work-orders/${quote.workOrderId}`}
              className="text-label underline-offset-4 hover:underline"
            >
              {quote.propertyName ?? "–"}
            </Link>
            {quote.customerName ? <span>{quote.customerName}</span> : null}
            <span className="tabular-nums">{formatMoney(quote.totalCents, quote.currency)}</span>
            {quote.deadlineAt ? (
              <span className="tabular-nums">
                {format(d.unansweredQuotes.deadline, { date: formatDateTime(quote.deadlineAt) })}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Visits with a technician or a time after their contract's end. Office. */
export async function VisitsAfterContractEnd() {
  let visits;
  try {
    visits = await listVisitsAfterContractEnd(await createClient());
  } catch {
    return loadError(d.visitsAfterEnd.error);
  }
  if (visits.length === 0) return null;
  return (
    <Section
      title={d.visitsAfterEnd.title}
      description={d.visitsAfterEnd.description}
      tone="warning"
    >
      <ul className="flex flex-col gap-2">
        {visits.map((visit) => (
          <li
            key={visit.workOrderId}
            className="flex flex-wrap items-baseline gap-x-3 text-body-sm"
          >
            <Link
              href={`/work-orders/${visit.workOrderId}`}
              className="text-label underline-offset-4 hover:underline"
            >
              {visit.propertyName}
            </Link>
            <span>
              {format(d.visitsAfterEnd.contractEnd, { date: formatDate(visit.contractEnd) })}
            </span>
            <span>
              {visit.windowFrom
                ? format(d.visitsAfterEnd.planned, { date: formatDateTime(visit.windowFrom) })
                : format(d.visitsAfterEnd.unplanned, {
                    month: visit.visitMonth ? monthLabel(visit.visitMonth, t) : "–",
                  })}
            </span>
            <span>{t.workOrders.status[visit.status]}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Admins: the scheduled jobs that are late or failed, with a link to their runs. */
export async function JobsAttention() {
  let late;
  try {
    late = jobsNeedingAttention(await loadJobOverview(await createClient()));
  } catch {
    return loadError(t.jobs.errors.load);
  }
  if (late.length === 0) return null;
  return (
    <Section title={d.jobs.title} tone="danger">
      <ul className="flex flex-col gap-1 text-body-sm">
        {late.map((job) => (
          <li key={job.job}>
            {format(job.health === "failed" ? d.jobs.failed : d.jobs.late, {
              job: t.jobs.names[job.job],
            })}
            {job.health === "failed" && job.latest?.error ? ` (${job.latest.error})` : ""}
          </li>
        ))}
      </ul>
      <Link href="/settings/jobs" className="text-label underline-offset-4 hover:underline">
        {d.jobs.link}
      </Link>
    </Section>
  );
}
