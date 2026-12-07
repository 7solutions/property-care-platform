import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { catalogItemFormValues, getCatalogItem, listAreas } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { CatalogItemForm } from "../item-form";

const t = getMessages();
const l = t.priceList;

export const metadata: Metadata = { title: `${l.form.editTitle} · ${t.app.name}` };

export default async function EditCatalogItemPage(props: PageProps<"/settings/price-list/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "priceList.manage")) {
    return <NoAccess session={session} body={l.errors.notAllowed} />;
  }
  const id = z.uuid().safeParse((await props.params).id);
  const [item, areas] = await Promise.all([
    id.success ? getCatalogItem(id.data) : Promise.resolve(null),
    listAreas(),
  ]);
  if (!item) notFound();
  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={l.form.editTitle}
          breadcrumb={{ href: "/settings/price-list", label: l.title }}
        />
        <CatalogItemForm
          initial={catalogItemFormValues(item)}
          areas={areas}
          edit={{ id: item.id, updatedAt: item.updated_at }}
        />
      </main>
    </AppShell>
  );
}
