import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadFailed } from "@/lib/data/load-error";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { Card, Detail } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import { ReportError } from "@/lib/reports/errors";
import { getReport, type Report } from "@/lib/reports/service";
import { createClient } from "@/lib/supabase/server";
import { listTechnicians } from "@/lib/work-orders/data";
import { formatWindow, workOrderStatusTone } from "@/lib/work-orders/display";
import { AnswersForm, GeneralPhotos, ReadingsForm, StartForm, SubmitForm } from "./entry";
import { PhotoStrip } from "./photos";
import { PublishForm, ReopenForm } from "./review";

const t = getMessages();
const r = t.reports;
const w = t.workOrders;

export const metadata: Metadata = { title: `${r.title} · ${t.app.name}` };

/**
 * The visit report (§4.1 steps 4–6): entry by the office in the pilot (AP-44), review with the
 * owner note, "Objavi izvještaj vlasniku" and return for correction (AP-45).
 */
export default async function ReportPage(props: PageProps<"/work-orders/[id]/report">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={w.errors.notAllowed} />;
  }
  const id = z.uuid().safeParse((await props.params).id);
  if (!id.success) notFound();

  const supabase = await createClient();
  let report: Report;
  try {
    report = await getReport({ supabase, session }, id.data);
  } catch (error) {
    if (error instanceof ReportError && error.code === "not_found") notFound();
    throw error;
  }
  const order = report.workOrder;
  const canEnter = canAct(session, "report.enter");
  const canPublish = canAct(session, "report.publish");
  const people = await names(supabase, [order.performedBy, order.enteredBy, order.publishedBy]);
  const technicians = canEnter && order.status === "scheduled" ? await listTechnicians() : [];
  const reportable = ["scheduled", "in_progress", "completed", "reviewed", "invoiced"].includes(
    order.status,
  );

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={`${r.title}: ${w.type[order.type]}, ${report.property?.name ?? "–"}`}
          breadcrumb={{ href: `/work-orders/${order.id}`, label: w.type[order.type] }}
          pill={
            <StatusPill tone={workOrderStatusTone[order.status]}>
              {w.status[order.status]}
            </StatusPill>
          }
          detail={[
            formatWindow(order.windowFrom, order.windowTo) ?? w.notPlanned,
            order.performedBy ? `${r.performedBy}: ${people.get(order.performedBy) ?? "–"}` : null,
            order.enteredBy && order.enteredVia
              ? format(r.enteredBy, {
                  name: people.get(order.enteredBy) ?? "–",
                  channel: r.channel[order.enteredVia],
                })
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />

        {!reportable ? (
          <p className="rounded-lg bg-surface-sunken p-4 text-body-sm text-ink-secondary">
            {order.status === "draft" ? r.notStarted : r.notAvailable}
          </p>
        ) : null}

        {order.status === "scheduled" ? (
          canEnter ? (
            <Card title={r.start.title}>
              <StartForm
                id={order.id}
                technicians={technicians}
                defaultTechnician={order.technicianId}
              />
            </Card>
          ) : (
            <p className="text-body text-ink-muted">{r.notStarted}</p>
          )
        ) : null}

        {order.status === "in_progress" && order.reopenReason ? (
          <p className="rounded-lg border border-warning-line bg-warning-soft p-4 text-body-sm text-ink">
            {format(r.reopened, { reason: order.reopenReason })}
          </p>
        ) : null}

        {order.status === "in_progress" && canEnter ? (
          <div className="grid items-start gap-5 lg:grid-cols-3">
            <div className="flex flex-col gap-5 lg:col-span-2">
              <Card title={r.checklist.title}>
                <AnswersForm key={order.updatedAt} report={report} />
              </Card>
            </div>
            <div className="flex flex-col gap-5">
              <Card title={r.meters.title}>
                <ReadingsForm key={order.updatedAt + report.readings.length} report={report} />
              </Card>
              <Card title={r.photos.general}>
                <GeneralPhotos report={report} />
              </Card>
              <Card title={r.submit.title}>
                <SubmitForm id={order.id} timeSpent={order.timeSpentMinutes} />
              </Card>
            </div>
          </div>
        ) : null}

        {["completed", "reviewed", "invoiced"].includes(order.status) ||
        (order.status === "in_progress" && !canEnter) ? (
          <div className="grid items-start gap-5 lg:grid-cols-3">
            <div className="flex flex-col gap-5 lg:col-span-2">
              <Card title={r.checklist.title}>
                <Summary report={report} />
              </Card>
              <Card title={r.meters.title}>
                <Readings report={report} />
              </Card>
              <Card title={r.photos.general}>
                {report.photos.some((photo) => photo.answerId === null) ? (
                  <PhotoStrip photos={report.photos.filter((photo) => photo.answerId === null)} />
                ) : (
                  <p className="text-body text-ink-muted">{r.photos.none}</p>
                )}
              </Card>
            </div>
            <div className="flex flex-col gap-5">
              <Card title={r.review.ownerNote}>
                {order.status === "completed" && canPublish ? (
                  <>
                    <p className="text-body-sm text-ink-secondary">{r.review.waiting}</p>
                    <PublishForm
                      id={order.id}
                      ownerNote={order.ownerNote}
                      canPublish={canPublish}
                    />
                    <ReopenForm id={order.id} />
                  </>
                ) : (
                  <>
                    <p className="text-body whitespace-pre-line text-ink">
                      {order.ownerNote ?? (
                        <span className="text-ink-muted">{t.common.notEntered}</span>
                      )}
                    </p>
                    {order.publishedAt ? (
                      <p role="status" className="text-body-sm text-success">
                        {format(order.publishedBy ? r.review.published : r.review.publishedAuto, {
                          date: formatDateTime(order.publishedAt),
                        })}
                      </p>
                    ) : (
                      <p className="text-body-sm text-ink-secondary">{r.review.waiting}</p>
                    )}
                  </>
                )}
                {order.timeSpentMinutes !== null ? (
                  <p className="text-caption text-ink-muted">
                    {format(r.review.timeSpent, { minutes: String(order.timeSpentMinutes) })}
                  </p>
                ) : null}
              </Card>
              <Card title={r.review.findings}>
                {report.findings.length === 0 ? (
                  <p className="text-body text-ink-muted">{r.review.noFindings}</p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {report.findings.map((finding) => (
                      <li key={finding.id} className="flex flex-col gap-1">
                        <Link
                          href={`/work-orders/${finding.id}`}
                          className="text-label text-ink hover:text-brand"
                        >
                          {finding.description ?? w.type.intervention}
                        </Link>
                        <span className="text-body-sm text-ink-muted">
                          {w.status[finding.status]} · {w.priority[finding.priority]}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        ) : null}
      </main>
    </AppShell>
  );
}

/** Names of the people shown in the header (performer, who entered, who published). */
async function names(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const { data, error } = await supabase.from("profiles").select("id, full_name").in("id", wanted);
  if (error) loadFailed("Report people", error);
  return new Map(
    ((data ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]),
  );
}

/** The answers as entered, item by item (read-only). */
function Summary({ report }: { report: Report }) {
  const rooms = new Map(report.rooms.map((room) => [room.id, room.name]));
  const items = report.workOrder.checklist;
  if (items.length === 0) return <p className="text-body text-ink-muted">{r.checklist.empty}</p>;
  return (
    <ol className="flex flex-col">
      {items.map((item) => {
        const answers = report.answers.filter((answer) => answer.itemId === item.id);
        return (
          <li
            key={item.id}
            className="flex flex-col gap-2 border-t border-line py-3 first:border-t-0 first:pt-0"
          >
            <span className="text-label text-ink">{item.text}</span>
            {answers.length === 0 ? (
              <span className="text-body-sm text-ink-muted">{r.review.noAnswer}</span>
            ) : (
              <ul className="flex flex-col gap-3">
                {answers.map((answer) => (
                  <li key={answer.id} className="flex flex-col gap-1">
                    <span className="text-body-sm text-ink">
                      {answer.roomId ? `${rooms.get(answer.roomId) ?? "–"}: ` : ""}
                      <span className={answer.result === "issue" ? "text-danger" : undefined}>
                        {r.result[answer.result]}
                      </span>
                      {answer.result === "issue" && answer.urgency
                        ? ` · ${r.urgencyLevels[answer.urgency]}`
                        : ""}
                      {answer.resolvedOnSite ? ` · ${r.resolvedOnSite}` : ""}
                    </span>
                    {answer.note ? (
                      <span className="text-body-sm whitespace-pre-line text-ink-secondary">
                        {answer.note}
                      </span>
                    ) : null}
                    <PhotoStrip
                      photos={report.photos.filter((photo) => photo.answerId === answer.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Readings({ report }: { report: Report }) {
  if (report.readings.length === 0)
    return <p className="text-body text-ink-muted">{t.common.notEntered}</p>;
  const meters = new Map(report.meters.map((meter) => [meter.id, meter]));
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      {report.readings.map((reading) => {
        const meter = meters.get(reading.meterId);
        return (
          <Detail key={reading.id} label={meter?.label ?? "–"}>
            {reading.value.toLocaleString("bs-BA", { maximumFractionDigits: 3 })}{" "}
            {meter ? t.meters.units[meter.unit] : ""}
            {reading.warning ? (
              <span className="block text-body-sm text-danger">
                {r.meters.warning[reading.warning]}
              </span>
            ) : null}
          </Detail>
        );
      })}
    </dl>
  );
}
