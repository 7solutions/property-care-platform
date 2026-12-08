import type { Metadata } from "next";
import Link from "next/link";
import { workOrderStatuses, workOrderTypes } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { pageSize } from "@/lib/customers/query";
import { format, getMessages } from "@/lib/i18n";
import { listTechnicians, listWorkOrders } from "@/lib/work-orders/data";
import { formatWindow, workOrderStatusTone } from "@/lib/work-orders/display";
import { parseWorkOrderListQuery, workOrderListHref } from "@/lib/work-orders/query";

const t = getMessages();
const w = t.workOrders;

export const metadata: Metadata = { title: `${w.title} · ${t.app.name}` };

/** Work order list with search and filters (AP-43). */
export default async function WorkOrdersPage(props: PageProps<"/work-orders">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={w.errors.notAllowed} />;
  }

  const query = parseWorkOrderListQuery(await props.searchParams);
  const [result, technicians] = await Promise.all([listWorkOrders(query), listTechnicians()]);
  const filtered = Boolean(query.q || query.status || query.type || query.technicianId);
  const pages = result ? Math.max(1, Math.ceil(result.total / pageSize)) : 1;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={w.title}
          detail={w.subtitle}
          actions={
            canAct(session, "workOrder.manage") ? (
              <Link href="/work-orders/new" className={buttonVariants()}>
                {w.new}
              </Link>
            ) : null
          }
        />

        <form role="search" action="/work-orders" className="flex flex-wrap items-end gap-3">
          <label className="sr-only" htmlFor="work-order-search">
            {w.search.label}
          </label>
          <Input
            id="work-order-search"
            type="search"
            name="q"
            defaultValue={query.q}
            placeholder={w.search.placeholder}
            className="w-full sm:w-72"
          />
          <label className="sr-only" htmlFor="work-order-status">
            {w.filter.status}
          </label>
          <Select
            id="work-order-status"
            name="status"
            defaultValue={query.status ?? ""}
            className="w-full sm:w-44"
          >
            <option value="">{w.filter.allStatuses}</option>
            {workOrderStatuses.map((status) => (
              <option key={status} value={status}>
                {w.status[status]}
              </option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="work-order-type">
            {w.filter.type}
          </label>
          <Select
            id="work-order-type"
            name="type"
            defaultValue={query.type ?? ""}
            className="w-full sm:w-48"
          >
            <option value="">{w.filter.allTypes}</option>
            {workOrderTypes.map((type) => (
              <option key={type} value={type}>
                {w.type[type]}
              </option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="work-order-technician">
            {w.filter.technician}
          </label>
          <Select
            id="work-order-technician"
            name="technician"
            defaultValue={query.technicianId ?? ""}
            className="w-full sm:w-48"
          >
            <option value="">{w.filter.allTechnicians}</option>
            {technicians.map((technician) => (
              <option key={technician.id} value={technician.id}>
                {technician.full_name}
              </option>
            ))}
          </Select>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            {w.search.submit}
          </button>
          {query.status !== "completed" ? (
            <Link
              href={workOrderListHref(query, { status: "completed", page: 1 })}
              className={buttonVariants({ variant: "ghost" })}
            >
              {w.filter.forReview}
            </Link>
          ) : null}
          {filtered ? (
            <Link href="/work-orders" className={buttonVariants({ variant: "ghost" })}>
              {w.search.clear}
            </Link>
          ) : null}
        </form>

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {!result ? (
            <p role="alert" className="p-5 text-body text-danger">
              {w.errors.unavailable}
            </p>
          ) : result.rows.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{filtered ? w.noResults : w.empty}</p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  {(["property", "type", "window", "technician", "status"] as const).map(
                    (column) => (
                      <th key={column} scope="col" className="px-5 py-3 font-medium">
                        {w.columns[column]}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.id} className="border-b border-line last:border-b-0">
                    <td className="px-5 py-3">
                      <Link
                        href={`/work-orders/${row.id}`}
                        className="text-label text-ink hover:text-brand"
                      >
                        {row.property?.name ?? "–"}
                      </Link>
                      {row.property ? (
                        <span className="block text-ink-muted">{row.property.city}</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {w.type[row.type]}
                      {row.contract && row.visit_number ? (
                        <span className="block text-ink-muted">
                          {row.contract.package_name} · {row.visit_number}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary tabular-nums">
                      {formatWindow(row.window_from, row.window_to) ?? w.notPlanned}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {row.technician?.full_name ?? "–"}
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill tone={workOrderStatusTone[row.status]}>
                        {w.status[row.status]}
                      </StatusPill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {result && result.total > 0 ? (
          <nav
            aria-label={t.common.pagination}
            className="flex flex-wrap items-center justify-between gap-3 text-body-sm text-ink-muted"
          >
            <span>{format(t.common.total, { count: String(result.total) })}</span>
            {pages > 1 ? (
              <div className="flex items-center gap-3">
                {query.page > 1 ? (
                  <Link
                    href={workOrderListHref(query, { page: query.page - 1 })}
                    className={buttonVariants({ variant: "secondary" })}
                  >
                    {t.common.previous}
                  </Link>
                ) : null}
                <span>
                  {format(t.common.pageOf, { page: String(query.page), pages: String(pages) })}
                </span>
                {query.page < pages ? (
                  <Link
                    href={workOrderListHref(query, { page: query.page + 1 })}
                    className={buttonVariants({ variant: "secondary" })}
                  >
                    {t.common.next}
                  </Link>
                ) : null}
              </div>
            ) : null}
          </nav>
        ) : null}
      </main>
    </AppShell>
  );
}
