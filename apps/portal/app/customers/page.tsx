import type { Metadata } from "next";
import Link from "next/link";
import { customerStatuses } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listCustomers } from "@/lib/customers/data";
import { customerStatusTone } from "@/lib/customers/display";
import { customerListHref, pageSize, parseCustomerListQuery } from "@/lib/customers/query";
import { countryName } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";

const t = getMessages();

export const metadata: Metadata = { title: `${t.customers.title} · ${t.app.name}` };

/** Customer list with search and status filter (AP-10, AP-11). */
export default async function CustomersPage(props: PageProps<"/customers">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  const query = parseCustomerListQuery(await props.searchParams);
  const result = await listCustomers(query);
  const filtered = Boolean(query.q || query.status);
  const pages = result ? Math.max(1, Math.ceil(result.total / pageSize)) : 1;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={t.customers.title}
          detail={t.customers.subtitle}
          actions={
            canAct(session, "customer.create") ? (
              <Link href="/customers/new" className={buttonVariants()}>
                {t.customers.new}
              </Link>
            ) : null
          }
        />

        <form role="search" action="/customers" className="flex flex-wrap items-end gap-3">
          <label className="sr-only" htmlFor="customer-search">
            {t.customers.search.label}
          </label>
          <Input
            id="customer-search"
            type="search"
            name="q"
            defaultValue={query.q}
            placeholder={t.customers.search.placeholder}
            className="w-full sm:w-80"
          />
          <label className="sr-only" htmlFor="customer-status">
            {t.customers.filter.label}
          </label>
          <Select
            id="customer-status"
            name="status"
            defaultValue={query.status ?? ""}
            className="w-full sm:w-56"
          >
            <option value="">{t.customers.filter.all}</option>
            {customerStatuses.map((status) => (
              <option key={status} value={status}>
                {t.customers.status[status]}
              </option>
            ))}
          </Select>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            {t.customers.search.submit}
          </button>
          {filtered ? (
            <Link href="/customers" className={buttonVariants({ variant: "ghost" })}>
              {t.customers.search.clear}
            </Link>
          ) : null}
        </form>

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {!result ? (
            <p role="alert" className="p-5 text-body text-danger">
              {t.customers.errors.unavailable}
            </p>
          ) : result.rows.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">
              {filtered ? t.customers.noResults : t.customers.empty}
            </p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  <th scope="col" className="px-5 py-3 font-medium">
                    {t.customers.columns.name}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {t.customers.columns.country}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {t.customers.columns.contact}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {t.customers.columns.status}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {t.customers.columns.source}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.id} className="border-b border-line last:border-b-0">
                    <td className="px-5 py-3">
                      <Link
                        href={`/customers/${row.id}`}
                        className="text-label text-ink hover:text-brand"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {row.country_of_residence ? countryName(row.country_of_residence) : "–"}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      <div className="flex flex-col">
                        {row.email ? <span>{row.email}</span> : null}
                        {row.phone ? <span>{row.phone}</span> : null}
                        {!row.email && !row.phone ? "–" : null}
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill tone={customerStatusTone[row.status]}>
                        {t.customers.status[row.status]}
                      </StatusPill>
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {row.source ? t.customers.source[row.source] : "–"}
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
                    href={customerListHref(query, { page: query.page - 1 })}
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
                    href={customerListHref(query, { page: query.page + 1 })}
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
