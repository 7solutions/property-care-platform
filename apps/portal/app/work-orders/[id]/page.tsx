import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  canCancelWorkOrder,
  canEditWorkOrder,
  canRestoreWorkOrder,
  contractEndedCancelReason,
} from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { Card, Detail } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import { monthLabel } from "@/lib/schedule/labels";
import { getWorkOrder, listTechnicians, workOrderFormValues } from "@/lib/work-orders/data";
import { formatWindow, workOrderStatusTone } from "@/lib/work-orders/display";
import { AssignControl, CancelControl, RestoreControl } from "./controls";
import { QuoteSection } from "./quote-section";

const t = getMessages();
const w = t.workOrders;
const f = w.fields;

export const metadata: Metadata = { title: `${w.title} · ${t.app.name}` };

/** Work order detail (AP-43): what, where, when and who, the checklist, and its actions. */
export default async function WorkOrderPage(props: PageProps<"/work-orders/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={w.errors.notAllowed} />;
  }

  const id = z.uuid().safeParse((await props.params).id);
  const order = id.success ? await getWorkOrder(id.data) : null;
  if (!order) notFound();

  const canManage = canAct(session, "workOrder.manage");
  const editable = canManage && canEditWorkOrder(order.status);
  const technicians = editable ? await listTechnicians() : [];
  const values = workOrderFormValues(order);
  const hasReport = ["scheduled", "in_progress", "completed", "reviewed", "invoiced"].includes(
    order.status,
  );
  const window = formatWindow(order.window_from, order.window_to);
  const propertyName = order.property?.name ?? "–";
  const notEntered = <span className="text-ink-muted">{t.common.notEntered}</span>;
  const visit =
    order.contract && order.visit_month && order.visit_number
      ? format(w.visitLabel, {
          package: order.contract.package_name,
          number: String(order.visit_number),
          month: `${monthLabel(order.visit_month, t)} ${order.visit_month.slice(0, 4)}`,
        })
      : null;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={`${w.type[order.type]}: ${propertyName}`}
          breadcrumb={{ href: "/work-orders", label: w.title }}
          pill={
            <StatusPill tone={workOrderStatusTone[order.status]}>
              {w.status[order.status]}
            </StatusPill>
          }
          detail={[window ?? w.notPlanned, order.technician?.full_name ?? w.noTechnician].join(
            " · ",
          )}
          actions={
            <>
              {hasReport ? (
                <Link
                  href={`/work-orders/${order.id}/report`}
                  className={buttonVariants({
                    variant: order.status === "completed" ? "primary" : "secondary",
                  })}
                >
                  {w.detail.report}
                </Link>
              ) : null}
              {editable ? (
                <Link
                  href={`/work-orders/${order.id}/edit`}
                  className={buttonVariants({ variant: "secondary" })}
                >
                  {t.common.edit}
                </Link>
              ) : null}
            </>
          }
        />

        {order.status === "draft" ? (
          <p className="rounded-lg border border-warning-line bg-warning-soft p-4 text-body-sm text-ink">
            {w.detail.draftNote}
          </p>
        ) : null}
        {order.status === "cancelled" ? (
          <p role="status" className="rounded-lg bg-surface-sunken p-4 text-body-sm text-ink">
            {order.cancel_reason === contractEndedCancelReason
              ? w.detail.contractEndedNote
              : format(w.detail.cancelledNote, { reason: order.cancel_reason ?? "–" })}
          </p>
        ) : null}
        {!canEditWorkOrder(order.status) && order.status !== "cancelled" ? (
          <p className="rounded-lg bg-surface-sunken p-4 text-body-sm text-ink-secondary">
            {w.detail.lockedNote}
          </p>
        ) : null}

        {canManage ? (
          <div className="flex flex-wrap gap-3">
            {editable ? (
              <AssignControl
                id={order.id}
                technicians={technicians}
                initial={{
                  technicianId: values.technicianId ?? "",
                  date: values.date ?? "",
                  timeFrom: values.timeFrom || "08:00",
                  timeTo: values.timeTo || "10:00",
                }}
              />
            ) : null}
            {canCancelWorkOrder(order.status) ? <CancelControl id={order.id} /> : null}
            {canRestoreWorkOrder(order.status) ? <RestoreControl id={order.id} /> : null}
          </div>
        ) : null}

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Card>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label={f.property}>
                {order.property ? (
                  <Link href={`/properties/${order.property.id}`} className="hover:text-brand">
                    {order.property.name}
                  </Link>
                ) : (
                  "–"
                )}
                {order.property ? (
                  <span className="block text-body-sm text-ink-muted">
                    {order.property.street}, {order.property.city}
                  </span>
                ) : null}
              </Detail>
              <Detail label={t.contracts.fields.customer}>
                {order.property?.customer ? (
                  <Link
                    href={`/customers/${order.property.customer.id}`}
                    className="hover:text-brand"
                  >
                    {order.property.customer.name}
                  </Link>
                ) : (
                  "–"
                )}
              </Detail>
              <Detail label={f.type}>{w.type[order.type]}</Detail>
              <Detail label={f.priority}>{w.priority[order.priority]}</Detail>
              <Detail label={f.window}>{window ?? notEntered}</Detail>
              <Detail label={f.technician}>{order.technician?.full_name ?? notEntered}</Detail>
              <Detail label={f.origin}>{w.origin[order.origin]}</Detail>
              {visit && order.contract ? (
                <Detail label={f.visit}>
                  <Link href={`/contracts/${order.contract.id}`} className="hover:text-brand">
                    {visit}
                  </Link>
                </Detail>
              ) : null}
            </dl>
            <dl>
              <Detail label={f.description}>
                {order.description ? (
                  <span className="whitespace-pre-line">{order.description}</span>
                ) : (
                  notEntered
                )}
              </Detail>
            </dl>
            <p className="text-caption text-ink-muted">
              {format(w.detail.created, { date: formatDateTime(order.created_at) })}
            </p>
          </Card>

          <Card title={f.checklist} description={order.template?.name}>
            {order.checklist.length === 0 ? (
              <p className="text-body text-ink-muted">{w.detail.checklistEmpty}</p>
            ) : (
              <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-ink">
                {order.checklist.map((item) => (
                  <li key={item.id}>
                    {item.text}
                    {item.photoRequired || item.perRoom ? (
                      <span className="text-body-sm text-ink-muted">
                        {" · "}
                        {[
                          item.photoRequired ? w.detail.photo : null,
                          item.perRoom ? w.detail.perRoom : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        {canAct(session, "quote.prepare") ? <QuoteSection session={session} order={order} /> : null}
      </main>
    </AppShell>
  );
}
