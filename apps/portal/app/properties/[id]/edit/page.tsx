import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listAreas } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { getProperty, propertyFormValues } from "@/lib/properties/data";
import { PropertyForm } from "../../property-form";

const t = getMessages();
const p = t.properties;

export const metadata: Metadata = { title: `${p.form.editTitle} · ${t.app.name}` };

export default async function EditPropertyPage(props: PageProps<"/properties/[id]/edit">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "property.update")) {
    return <NoAccess session={session} body={p.errors.notAllowed} />;
  }

  const id = z.uuid().safeParse((await props.params).id);
  const property = id.success ? await getProperty(id.data) : null;
  if (!property || property.deleted_at) notFound();
  // Active areas, and the property's own even if it was retired since.
  const areas = (await listAreas()).filter((area) => area.active || area.id === property.area_id);

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={p.form.editTitle}
          breadcrumb={{ href: `/properties/${property.id}`, label: property.name }}
        />
        <PropertyForm
          initial={propertyFormValues(property)}
          customers={[]}
          areas={areas}
          edit={{
            id: property.id,
            updatedAt: property.updated_at,
            customerName: property.customer?.name ?? "–",
          }}
          cancelHref={`/properties/${property.id}`}
        />
      </main>
    </AppShell>
  );
}
