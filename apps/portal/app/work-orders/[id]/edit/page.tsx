import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { canEditWorkOrder } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import {
  getWorkOrder,
  listChecklistTemplates,
  listTechnicians,
  workOrderFormValues,
} from "@/lib/work-orders/data";
import { WorkOrderForm } from "../../work-order-form";

const t = getMessages();
const w = t.workOrders;

export const metadata: Metadata = { title: `${w.form.editTitle} · ${t.app.name}` };

/** Changes to a draft or scheduled work order; later statuses are not changed in the portal. */
export default async function EditWorkOrderPage(props: PageProps<"/work-orders/[id]/edit">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.manage")) {
    return <NoAccess session={session} body={w.errors.notAllowed} />;
  }
  const id = z.uuid().safeParse((await props.params).id);
  const order = id.success ? await getWorkOrder(id.data) : null;
  if (!order) notFound();
  if (!canEditWorkOrder(order.status)) redirect(`/work-orders/${order.id}`);

  const [technicians, templates] = await Promise.all([
    listTechnicians(),
    listChecklistTemplates({ activeOnly: true }),
  ]);
  const options = templates.map((template) => ({
    id: template.id,
    name: template.name,
    type: template.work_order_type,
    packageName: template.package?.name ?? null,
  }));
  // The order keeps its template even if it was deactivated since; saving must not drop it.
  if (order.checklist_template_id && !options.some((o) => o.id === order.checklist_template_id)) {
    options.push({
      id: order.checklist_template_id,
      name: order.template?.name ?? "–",
      type: order.type,
      packageName: null,
    });
  }
  const propertyLabel = `${order.property?.name ?? ""} · ${order.property?.customer?.name ?? ""}`;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={w.form.editTitle}
          breadcrumb={{ href: `/work-orders/${order.id}`, label: order.property?.name ?? w.title }}
        />
        <WorkOrderForm
          initial={workOrderFormValues(order)}
          properties={[]}
          technicians={technicians}
          templates={options}
          fixedProperty={{ id: order.property_id, label: propertyLabel }}
          edit={{ id: order.id, updatedAt: order.updated_at }}
          cancelHref={`/work-orders/${order.id}`}
        />
      </main>
    </AppShell>
  );
}
