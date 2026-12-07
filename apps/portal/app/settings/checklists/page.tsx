import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { listChecklistTemplates } from "@/lib/work-orders/data";

const t = getMessages();
const k = t.checklists;

export const metadata: Metadata = { title: `${k.title} · ${t.app.name}` };

/** Checklist templates (§8): office staff read them, admins change them. */
export default async function ChecklistsPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={k.errors.notAllowed} />;
  }
  const canManage = canAct(session, "checklist.manage");
  const templates = await listChecklistTemplates();

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={k.title}
          detail={canManage ? k.subtitle : `${k.subtitle} ${k.readOnly}`}
          actions={
            canManage ? (
              <Link href="/settings/checklists/new" className={buttonVariants()}>
                {k.new}
              </Link>
            ) : null
          }
        />
        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {templates.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{k.empty}</p>
          ) : (
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-line text-caption text-ink-muted">
                  {(["name", "type", "package", "items", "status"] as const).map((column) => (
                    <th key={column} scope="col" className="px-5 py-3 font-medium">
                      {k.columns[column]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {templates.map((template) => (
                  <tr key={template.id} className="border-b border-line align-top last:border-b-0">
                    <td className="px-5 py-3">
                      <Link
                        href={`/settings/checklists/${template.id}`}
                        className="text-label text-ink hover:text-brand"
                      >
                        {template.name}
                      </Link>
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {t.workOrders.type[template.work_order_type]}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary">
                      {template.package?.name ?? k.allPackages}
                    </td>
                    <td className="px-5 py-3 text-ink-secondary tabular-nums">
                      {template.items.length}
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill tone={template.active ? "brand" : "neutral"}>
                        {k.status[template.active ? "active" : "inactive"]}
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
