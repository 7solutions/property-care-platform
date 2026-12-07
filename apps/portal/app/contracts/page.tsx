import type { Metadata } from "next";
import Link from "next/link";
import { contractStatuses, formatMoney } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { listContracts } from "@/lib/contracts/data";
import { contractStatusTone } from "@/lib/contracts/display";
import { contractListHref, parseContractListQuery } from "@/lib/contracts/query";
import { pageSize } from "@/lib/customers/query";
import { formatDate } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";

const t = getMessages();
const c = t.contracts;

export const metadata: Metadata = { title: `${c.title} · ${t.app.name}` };

/** Contract list with search, status and package filters (AP-30). */
export default async function ContractsPage(props: PageProps<"/contracts">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "contract.view")) {
    return <NoAccess session={session} body={c.errors.notAllowed} />;
  }

  const query = parseContractListQuery(await props.searchParams);
  const [result, packages] = await Promise.all([listContracts(query), listPackages()]);
  const filtered = Boolean(query.q || query.status || query.packageId);
  const pages = result ? Math.max(1, Math.ceil(result.total / pageSize)) : 1;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={c.title}
          detail={c.subtitle}
          actions={
            canAct(session, "contract.draft") ? (
              <Link href="/contracts/new" className={buttonVariants()}>
                {c.new}
              </Link>
            ) : null
          }
        />

        <form role="search" action="/contracts" className="flex flex-wrap items-end gap-3">
          <label className="sr-only" htmlFor="contract-search">
            {c.search.label}
          </label>
          <Input
            id="contract-search"
            type="search"
            name="q"
            defaultValue={query.q}
            placeholder={c.search.placeholder}
            className="w-full sm:w-80"
          />
          <label className="sr-only" htmlFor="contract-status">
            {c.filter.status}
          </label>
          <Select
            id="contract-status"
            name="status"
            defaultValue={query.status ?? ""}
            className="w-full sm:w-48"
          >
            <option value="">{c.filter.allStatuses}</option>
            {contractStatuses.map((status) => (
              <option key={status} value={status}>
                {c.status[status]}
              </option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="contract-package">
            {c.filter.package}
          </label>
          <Select
            id="contract-package"
            name="package"
            defaultValue={query.packageId ?? ""}
            className="w-full sm:w-48"
          >
            <option value="">{c.filter.allPackages}</option>
            {packages.map((pkg) => (
              <option key={pkg.id} value={pkg.id}>
                {pkg.name}
              </option>
            ))}
          </Select>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            {c.search.submit}
          </button>
          {filtered ? (
            <Link href="/contracts" className={buttonVariants({ variant: "ghost" })}>
              {c.search.clear}
            </Link>
          ) : null}
        </form>

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {!result ? (
            <p role="alert" className="p-5 text-body text-danger">
              {c.errors.unavailable}
            </p>
          ) : result.rows.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{filtered ? c.noResults : c.empty}</p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  {(["property", "customer", "package", "price", "period", "status"] as const).map(
                    (column) => (
                      <th key={column} scope="col" className="px-5 py-3 font-medium">
                        {c.columns[column]}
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
                        href={`/contracts/${row.id}`}
                        className="text-label text-ink hover:text-brand"
                      >
                        {row.property?.name ?? "–"}
                      </Link>
                      {row.property ? (
                        <span className="block text-ink-muted">{row.property.city}</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {row.customer ? (
                        <Link href={`/customers/${row.customer.id}`} className="hover:text-brand">
                          {row.customer.name}
                        </Link>
                      ) : (
                        "–"
                      )}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">{row.package_name}</td>
                    <td className="px-5 py-3 text-ink-secondary tabular-nums">
                      {formatMoney(row.price_cents, row.currency)}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {row.end_date
                        ? format(c.period, {
                            start: formatDate(row.start_date),
                            end: formatDate(row.end_date),
                          })
                        : format(c.fromDate, { date: formatDate(row.start_date) })}
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill tone={contractStatusTone[row.effectiveStatus]}>
                        {c.status[row.effectiveStatus]}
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
                    href={contractListHref(query, { page: query.page - 1 })}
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
                    href={contractListHref(query, { page: query.page + 1 })}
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
