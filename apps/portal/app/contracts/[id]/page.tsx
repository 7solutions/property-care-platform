import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatMoney } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { Card, Detail } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { contractToday, getContract } from "@/lib/contracts/data";
import { firstOfNextMonth } from "@/lib/contracts/defaults";
import { contractStatusTone } from "@/lib/contracts/display";
import { formatDate, formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import { ActivateControl, ChangePackageControl, DeleteDraftControl, EndControl } from "./controls";

const t = getMessages();
const c = t.contracts;
const f = c.fields;

export const metadata: Metadata = { title: `${c.title} · ${t.app.name}` };

/** Contract detail (AP-30): package terms as agreed, limits and authority, and its actions. */
export default async function ContractPage(props: PageProps<"/contracts/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "contract.view")) {
    return <NoAccess session={session} body={c.errors.notAllowed} />;
  }

  const id = z.uuid().safeParse((await props.params).id);
  const contract = id.success ? await getContract(id.data) : null;
  if (!contract) notFound();

  const status = contract.effectiveStatus;
  const isAdmin = canAct(session, "contract.manage");
  const canEdit =
    (status === "draft" && canAct(session, "contract.draft")) || (status === "active" && isAdmin);
  const canChangePackage = status === "active" && canAct(session, "contract.changePackage");
  const packages = canChangePackage ? await listPackages({ activeOnly: true }) : [];
  const today = contractToday();
  const money = (cents: number) => formatMoney(cents, contract.currency);
  const propertyName = contract.property?.name ?? "";

  const period = contract.end_date
    ? format(c.period, {
        start: formatDate(contract.start_date),
        end: formatDate(contract.end_date),
      })
    : `${format(c.fromDate, { date: formatDate(contract.start_date) })} · ${c.detail.openEnded}`;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={`${c.sections.contract}: ${propertyName}`}
          breadcrumb={{ href: "/contracts", label: c.title }}
          pill={<StatusPill tone={contractStatusTone[status]}>{c.status[status]}</StatusPill>}
          detail={`${contract.package_name} · ${money(contract.price_cents)} · ${period}`}
          actions={
            canEdit ? (
              <Link
                href={`/contracts/${contract.id}/edit`}
                className={buttonVariants({ variant: "secondary" })}
              >
                {t.common.edit}
              </Link>
            ) : null
          }
        />

        {status === "draft" ? (
          <p className="rounded-lg border border-warning-line bg-warning-soft p-4 text-body-sm text-ink">
            {c.detail.draftNote}
          </p>
        ) : null}

        {status === "draft" && isAdmin ? (
          <div className="flex flex-wrap gap-3">
            <ActivateControl id={contract.id} />
            <DeleteDraftControl id={contract.id} name={propertyName} />
          </div>
        ) : null}
        {status === "active" && isAdmin ? (
          <div className="flex flex-wrap gap-3">
            {canChangePackage ? (
              <ChangePackageControl
                id={contract.id}
                currentPackageId={contract.package_id}
                packages={packages}
                defaultDate={firstOfNextMonth(today)}
              />
            ) : null}
            <EndControl id={contract.id} defaultDate={contract.end_date ?? today} />
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-2">
          <Card title={c.sections.contract}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label={f.property}>
                {contract.property ? (
                  <Link href={`/properties/${contract.property.id}`} className="hover:text-brand">
                    {contract.property.name}
                  </Link>
                ) : (
                  "–"
                )}
                {contract.property ? (
                  <span className="block text-body-sm text-ink-muted">
                    {contract.property.street}, {contract.property.city}
                  </span>
                ) : null}
              </Detail>
              <Detail label={f.customer}>
                {contract.customer ? (
                  <Link href={`/customers/${contract.customer.id}`} className="hover:text-brand">
                    {contract.customer.name}
                  </Link>
                ) : (
                  "–"
                )}
              </Detail>
              <Detail label={f.price}>{money(contract.price_cents)}</Detail>
              <Detail label={f.startDate}>{formatDate(contract.start_date)}</Detail>
              <Detail label={f.endDate}>
                {contract.end_date ? formatDate(contract.end_date) : c.detail.openEnded}
              </Detail>
              <Detail label={f.noticePeriodDays}>
                {format(c.detail.notice, { days: String(contract.notice_period_days) })}
              </Detail>
              {contract.activated_at ? (
                <Detail label={f.activated}>
                  {format(c.detail.activatedBy, {
                    date: formatDateTime(contract.activated_at),
                    name: contract.activated_by_profile?.full_name ?? "–",
                  })}
                </Detail>
              ) : null}
            </dl>
          </Card>

          <Card title={c.sections.package} description={c.detail.snapshot}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label={f.package}>{contract.package_name}</Detail>
              <Detail label={f.visitsPerMonth}>
                {format(c.detail.visits, { count: String(contract.visits_per_month) })}
              </Detail>
            </dl>
            <div className="flex flex-col gap-2">
              <span className="text-caption text-ink-muted">{f.includedServices}</span>
              {contract.included_services.length > 0 ? (
                <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-ink">
                  {contract.included_services.map((service) => (
                    <li key={service}>{service}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-body text-ink-muted">{c.detail.noServices}</p>
              )}
            </div>
          </Card>
        </div>

        <Card title={c.sections.terms}>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Detail label={f.limitWithoutApproval}>
              {money(contract.limit_without_approval_cents)}
            </Detail>
            <Detail label={f.emergencyLimit}>{money(contract.emergency_limit_cents)}</Detail>
            <Detail label={f.responseDeadlineHours}>
              {format(c.detail.hours, { hours: String(contract.response_deadline_hours) })}
            </Detail>
          </dl>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Detail label={f.scopeOfAuthority}>
              {contract.scope_of_authority ? (
                <span className="whitespace-pre-line">{contract.scope_of_authority}</span>
              ) : (
                <span className="text-ink-muted">{t.common.notEntered}</span>
              )}
            </Detail>
            <Detail label={f.notes}>
              {contract.notes ? (
                <span className="whitespace-pre-line">{contract.notes}</span>
              ) : (
                <span className="text-ink-muted">{t.common.notEntered}</span>
              )}
            </Detail>
          </dl>
        </Card>
      </main>
    </AppShell>
  );
}
