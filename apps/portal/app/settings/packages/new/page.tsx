import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { PackageForm } from "../package-form";

const t = getMessages();
const k = t.packages;

export const metadata: Metadata = { title: `${k.form.newTitle} · ${t.app.name}` };

export default async function NewPackagePage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "package.manage")) {
    return <NoAccess session={session} body={k.errors.notAllowed} />;
  }
  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={k.form.newTitle}
          breadcrumb={{ href: "/settings/packages", label: k.title }}
        />
        <PackageForm initial={{ currency: "EUR", visitsPerMonth: "1", active: "on" }} />
      </main>
    </AppShell>
  );
}
