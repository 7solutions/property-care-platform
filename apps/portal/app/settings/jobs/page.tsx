import type { Metadata } from "next";
import type { JobHealth, JobStatus } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { Card } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill, type PillTone } from "@/components/layout/status-pill";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import { loadJobOverview, type JobOverview, type JobRun } from "@/lib/jobs/data";
import { createClient } from "@/lib/supabase/server";

const t = getMessages();
const j = t.jobs;

export const metadata: Metadata = { title: `${j.title} · ${t.app.name}` };

const healthTone: Record<JobHealth, PillTone> = {
  ok: "brand",
  late: "warning",
  failed: "danger",
  never: "neutral",
};

const statusTone: Record<JobStatus, PillTone> = {
  running: "info",
  succeeded: "brand",
  failed: "danger",
  skipped: "neutral",
};

/** "created 3 · removed 2": a run's counts with their labels; unknown keys as they are. */
function countsText(run: JobRun): string {
  const labels = j.counts as Record<string, string>;
  return Object.entries(run.counts)
    .map(([key, value]) => `${labels[key] ?? key} ${String(value)}`)
    .join(" · ");
}

function RunsTable({ overview }: { overview: JobOverview }) {
  if (overview.recent.length === 0) {
    return <p className="text-body-sm text-ink-muted">{j.none}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-body-sm">
        <thead>
          <tr className="border-b border-line text-caption text-ink-muted">
            {(["started", "status", "period", "result"] as const).map((column) => (
              <th key={column} scope="col" className="px-3 py-2 font-medium">
                {j.columns[column]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {overview.recent.map((run) => (
            <tr
              key={`${run.startedAt}-${run.status}`}
              className="border-b border-line last:border-b-0"
            >
              <td className="px-3 py-2 text-ink-secondary tabular-nums">
                {formatDateTime(run.startedAt)}
              </td>
              <td className="px-3 py-2">
                <StatusPill tone={statusTone[run.status]}>{j.status[run.status]}</StatusPill>
              </td>
              <td className="px-3 py-2 text-ink-secondary">{run.period ?? "–"}</td>
              <td className="px-3 py-2 text-ink-secondary">
                {run.error ? (
                  <span className="text-danger">{run.error}</span>
                ) : (
                  countsText(run) || "–"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * "Zakazani poslovi" (admins, decided 2026-12-17): each scheduled job with its state (ok, late,
 * failed, never run), its last run and last success, and its latest runs per tenant.
 */
export default async function JobsPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "jobs.view")) {
    return <NoAccess session={session} body={j.errors.notAllowed} />;
  }
  let overview: JobOverview[] | null;
  try {
    overview = await loadJobOverview(await createClient());
  } catch {
    overview = null;
  }

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={j.title} detail={j.subtitle} />
        {overview === null ? (
          <p role="alert" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
            {j.errors.load}
          </p>
        ) : (
          <>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-body-sm">
                  <thead>
                    <tr className="border-b border-line text-caption text-ink-muted">
                      {(["job", "schedule", "health", "lastRun", "lastSuccess"] as const).map(
                        (column) => (
                          <th key={column} scope="col" className="px-3 py-2 font-medium">
                            {j.columns[column]}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {overview.map((job) => (
                      <tr key={job.job} className="border-b border-line last:border-b-0">
                        <td className="px-3 py-2">
                          <a href={`#${job.job}`} className="text-label text-ink hover:text-brand">
                            {j.names[job.job]}
                          </a>
                        </td>
                        <td className="px-3 py-2 text-ink-secondary">{j.schedules[job.job]}</td>
                        <td className="px-3 py-2">
                          <StatusPill tone={healthTone[job.health]}>
                            {j.health[job.health]}
                          </StatusPill>
                        </td>
                        <td className="px-3 py-2 text-ink-secondary tabular-nums">
                          {job.latest ? formatDateTime(job.latest.startedAt) : "–"}
                        </td>
                        <td className="px-3 py-2 text-ink-secondary tabular-nums">
                          {job.lastSuccessAt ? formatDateTime(job.lastSuccessAt) : "–"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-caption text-ink-muted">{j.times}</p>
            </Card>
            {overview.map((job) => (
              <div key={job.job} id={job.job}>
                <Card title={format(j.recent, { job: j.names[job.job] })}>
                  <RunsTable overview={job} />
                </Card>
              </div>
            ))}
          </>
        )}
      </main>
    </AppShell>
  );
}
