import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { Card } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { getChecklistTemplate } from "@/lib/work-orders/data";
import { ChecklistForm } from "../checklist-form";

const t = getMessages();
const k = t.checklists;

export const metadata: Metadata = { title: `${k.title} · ${t.app.name}` };

/** A template: admins edit it, dispatchers read it. */
export default async function ChecklistPage(props: PageProps<"/settings/checklists/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={k.errors.notAllowed} />;
  }
  const id = z.uuid().safeParse((await props.params).id);
  const template = id.success ? await getChecklistTemplate(id.data) : null;
  if (!template) notFound();
  const canManage = canAct(session, "checklist.manage");
  const packages = canManage ? await listPackages() : [];

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={canManage ? k.form.editTitle : template.name}
          breadcrumb={{ href: "/settings/checklists", label: k.title }}
          pill={
            <StatusPill tone={template.active ? "brand" : "neutral"}>
              {k.status[template.active ? "active" : "inactive"]}
            </StatusPill>
          }
          detail={`${t.workOrders.type[template.work_order_type]} · ${template.package?.name ?? k.allPackages}`}
        />
        {canManage ? (
          <ChecklistForm
            initial={{
              name: template.name,
              workOrderType: template.work_order_type,
              packageId: template.package_id ?? "",
              active: template.active ? "on" : "",
            }}
            initialItems={template.items}
            packages={packages}
            edit={{ id: template.id, updatedAt: template.updated_at }}
          />
        ) : (
          <Card title={k.fields.items} description={k.copyNote}>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-ink">
              {template.items.map((item) => (
                <li key={item.id}>
                  {item.text}
                  {item.photoRequired || item.perRoom ? (
                    <span className="text-body-sm text-ink-muted">
                      {" · "}
                      {[
                        item.photoRequired ? k.fields.photoRequired : null,
                        item.perRoom ? k.fields.perRoom : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          </Card>
        )}
      </main>
    </AppShell>
  );
}
