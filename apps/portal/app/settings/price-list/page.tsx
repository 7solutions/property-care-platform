import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { Card } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listAreas, listCatalogItems } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { AddArea } from "./add-area";

const t = getMessages();
const l = t.priceList;

export const metadata: Metadata = { title: `${l.title} · ${t.app.name}` };

/** Extra services and their price per area (AP-32), and the areas themselves (AP-03). */
export default async function PriceListPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "contract.view")) {
    return <NoAccess session={session} body={l.errors.notAllowed} />;
  }
  const canManage = canAct(session, "priceList.manage");
  const [areas, items] = await Promise.all([listAreas(), listCatalogItems()]);

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={l.title}
          detail={canManage ? l.subtitle : `${l.subtitle} ${l.readOnly}`}
          actions={
            canManage && areas.length > 0 ? (
              <Link href="/settings/price-list/new" className={buttonVariants()}>
                {l.newItem}
              </Link>
            ) : null
          }
        />

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {items.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">
              {areas.length === 0 ? l.noAreas : l.empty}
            </p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  <th scope="col" className="px-5 py-3 font-medium">
                    {l.columns.service}
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    {l.columns.unit}
                  </th>
                  {areas.map((area) => (
                    <th key={area.id} scope="col" className="px-5 py-3 text-right font-medium">
                      {area.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-line align-top last:border-b-0">
                    <td className="px-5 py-3">
                      {canManage ? (
                        <Link
                          href={`/settings/price-list/${item.id}`}
                          className="text-label text-ink hover:text-brand"
                        >
                          {item.name}
                        </Link>
                      ) : (
                        <span className="text-label text-ink">{item.name}</span>
                      )}
                      <span className="mt-1 flex flex-wrap gap-2">
                        {item.requires_approval ? (
                          <StatusPill tone="warning">{l.approvalRequired}</StatusPill>
                        ) : null}
                        {item.active ? null : <StatusPill tone="neutral">{l.inactive}</StatusPill>}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">{l.unit[item.unit]}</td>
                    {areas.map((area) => {
                      const price = item.prices.find((row) => row.area_id === area.id);
                      return (
                        <td
                          key={area.id}
                          className="px-5 py-3 text-right text-ink-secondary tabular-nums"
                        >
                          {price ? (
                            formatMoney(price.price_cents, price.currency)
                          ) : (
                            <span className="text-ink-muted" title={l.notOffered}>
                              –<span className="sr-only">{l.notOffered}</span>
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <Card title={l.areas.title} description={l.areas.description} className="max-w-3xl">
          {areas.length === 0 ? (
            <p className="text-body text-ink-muted">{l.areas.empty}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {areas.map((area) => (
                <li
                  key={area.id}
                  className="rounded-pill bg-surface-sunken px-3 py-1 text-body-sm text-ink"
                >
                  {area.name}
                </li>
              ))}
            </ul>
          )}
          {canManage ? <AddArea /> : null}
        </Card>
      </main>
    </AppShell>
  );
}
