import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { ChecklistForm } from "../checklist-form";

const t = getMessages();
const k = t.checklists;

export const metadata: Metadata = { title: `${k.form.newTitle} · ${t.app.name}` };

export default async function NewChecklistPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "checklist.manage")) {
    return <NoAccess session={session} body={k.errors.notAllowed} />;
  }
  const packages = await listPackages();
  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={k.form.newTitle}
          breadcrumb={{ href: "/settings/checklists", label: k.title }}
        />
        <ChecklistForm
          initial={{ workOrderType: "visit", active: "on" }}
          initialItems={[]}
          packages={packages}
        />
      </main>
    </AppShell>
  );
}
