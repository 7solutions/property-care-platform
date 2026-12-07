import type { Metadata } from "next";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPropertyOptions } from "@/lib/contracts/data";
import { getMessages } from "@/lib/i18n";
import { listChecklistTemplates, listTechnicians } from "@/lib/work-orders/data";
import { WorkOrderForm } from "../work-order-form";

const t = getMessages();
const w = t.workOrders;

export const metadata: Metadata = { title: `${w.form.newTitle} · ${t.app.name}` };

/** New work order; from a property's page the property is chosen already (?property=). */
export default async function NewWorkOrderPage(props: PageProps<"/work-orders/new">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.manage")) {
    return <NoAccess session={session} body={w.errors.notAllowed} />;
  }

  const [properties, technicians, templates] = await Promise.all([
    listPropertyOptions(),
    listTechnicians(),
    listChecklistTemplates({ activeOnly: true }),
  ]);
  const requested = z.uuid().safeParse((await props.searchParams).property);
  const preselected = requested.success
    ? properties.find((property) => property.id === requested.data)
    : undefined;
  const label = (property: (typeof properties)[number]) =>
    `${property.name} · ${property.customer?.name ?? ""}`;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={w.form.newTitle} breadcrumb={{ href: "/work-orders", label: w.title }} />
        <WorkOrderForm
          initial={{ propertyId: preselected?.id ?? "", type: "intervention", priority: "normal" }}
          properties={properties.map((property) => ({ id: property.id, label: label(property) }))}
          technicians={technicians}
          templates={templates.map((template) => ({
            id: template.id,
            name: template.name,
            type: template.work_order_type,
            packageName: template.package?.name ?? null,
          }))}
          fixedProperty={
            preselected ? { id: preselected.id, label: label(preselected) } : undefined
          }
          cancelHref={preselected ? `/properties/${preselected.id}` : "/work-orders"}
        />
      </main>
    </AppShell>
  );
}
