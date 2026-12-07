import type { Metadata } from "next";
import Link from "next/link";
import { propertyStatuses } from "@pcp/shared";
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
import { listProperties } from "@/lib/properties/data";
import { propertyStatusTone } from "@/lib/properties/display";
import { parsePropertyListQuery, propertyListHref } from "@/lib/properties/query";

const t = getMessages();
const p = t.properties;

export const metadata: Metadata = { title: `${p.title} · ${t.app.name}` };

/** Property list with search and status filter (AP-20). */
export default async function PropertiesPage(props: PageProps<"/properties">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  const query = parsePropertyListQuery(await props.searchParams);
  const result = await listProperties(query);
  const filtered = Boolean(query.q || query.status);
  const pages = result ? Math.max(1, Math.ceil(result.total / pageSize)) : 1;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={p.title}
          detail={p.subtitle}
          actions={
            canAct(session, "property.create") ? (
              <Link href="/properties/new" className={buttonVariants()}>
                {p.new}
              </Link>
            ) : null
          }
        />

        <form role="search" action="/properties" className="flex flex-wrap items-end gap-3">
          <label className="sr-only" htmlFor="property-search">
            {p.search.label}
          </label>
          <Input
            id="property-search"
            type="search"
            name="q"
            defaultValue={query.q}
            placeholder={p.search.placeholder}
            className="w-full sm:w-80"
          />
          <label className="sr-only" htmlFor="property-status">
            {p.filter.label}
          </label>
          <Select
            id="property-status"
            name="status"
            defaultValue={query.status ?? ""}
            className="w-full sm:w-56"
          >
            <option value="">{p.filter.all}</option>
            {propertyStatuses.map((status) => (
              <option key={status} value={status}>
                {p.status[status]}
              </option>
            ))}
          </Select>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            {p.search.submit}
          </button>
          {filtered ? (
            <Link href="/properties" className={buttonVariants({ variant: "ghost" })}>
              {p.search.clear}
            </Link>
          ) : null}
        </form>

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {!result ? (
            <p role="alert" className="p-5 text-body text-danger">
              {p.errors.unavailable}
            </p>
          ) : result.rows.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{filtered ? p.noResults : p.empty}</p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  <th scope="col" className="px-5 py-3 font-medium">
                    {p.columns.name}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {p.columns.address}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {p.columns.customer}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {p.columns.type}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {p.columns.status}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.id} className="border-b border-line last:border-b-0">
                    <td className="px-5 py-3">
                      <Link
                        href={`/properties/${row.id}`}
                        className="text-label text-ink hover:text-brand"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      <div className="flex flex-col">
                        <span>{row.street}</span>
                        <span>
                          {[row.postal_code, row.city].filter(Boolean).join(" ")}
                          {row.area ? ` · ${row.area.name}` : ""}
                        </span>
                      </div>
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
                    <td className="px-5 py-3 text-ink-secondary">{p.type[row.type]}</td>
                    <td className="px-5 py-3">
                      <StatusPill tone={propertyStatusTone[row.status]}>
                        {p.status[row.status]}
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
                    href={propertyListHref(query, { page: query.page - 1 })}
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
                    href={propertyListHref(query, { page: query.page + 1 })}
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
