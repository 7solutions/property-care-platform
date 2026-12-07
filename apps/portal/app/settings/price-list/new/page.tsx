import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listAreas } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { CatalogItemForm } from "../item-form";

const t = getMessages();
const l = t.priceList;

export const metadata: Metadata = { title: `${l.form.newTitle} · ${t.app.name}` };

export default async function NewCatalogItemPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "priceList.manage")) {
    return <NoAccess session={session} body={l.errors.notAllowed} />;
  }
  const areas = await listAreas();
  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={l.form.newTitle}
          breadcrumb={{ href: "/settings/price-list", label: l.title }}
        />
        <CatalogItemForm initial={{ unit: "flat", active: "on" }} areas={areas} />
      </main>
    </AppShell>
  );
}
