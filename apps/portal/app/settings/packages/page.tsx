import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";

const t = getMessages();
const k = t.packages;

export const metadata: Metadata = { title: `${k.title} · ${t.app.name}` };

/** Package catalogue (AP-31): office staff read it, admins change it. */
export default async function PackagesPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "contract.view")) {
    return <NoAccess session={session} body={k.errors.notAllowed} />;
  }
  const canManage = canAct(session, "package.manage");
  const packages = await listPackages();

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={k.title}
          detail={canManage ? k.subtitle : `${k.subtitle} ${k.readOnly}`}
          actions={
            canManage ? (
              <Link href="/settings/packages/new" className={buttonVariants()}>
                {k.new}
              </Link>
            ) : null
          }
        />
        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {packages.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{k.empty}</p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  {(["name", "visits", "services", "price", "status"] as const).map((column) => (
                    <th key={column} scope="col" className="px-5 py-3 font-medium">
                      {k.columns[column]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {packages.map((pkg) => (
                  <tr key={pkg.id} className="border-b border-line align-top last:border-b-0">
                    <td className="px-5 py-3">
                      {canManage ? (
                        <Link
                          href={`/settings/packages/${pkg.id}`}
                          className="text-label text-ink hover:text-brand"
                        >
                          {pkg.name}
                        </Link>
                      ) : (
                        <span className="text-label text-ink">{pkg.name}</span>
                      )}
                      {pkg.description ? (
                        <span className="block text-ink-muted">{pkg.description}</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary tabular-nums">
                      {pkg.visits_per_month}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {pkg.included_services.join(", ") || "–"}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary tabular-nums">
                      {formatMoney(pkg.price_cents, pkg.currency)}
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill tone={pkg.active ? "brand" : "neutral"}>
                        {k.status[pkg.active ? "active" : "inactive"]}
                      </StatusPill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </AppShell>
  );
}
