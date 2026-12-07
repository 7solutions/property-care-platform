import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { CustomerForm } from "../customer-form";

const t = getMessages();

export const metadata: Metadata = { title: `${t.customers.form.newTitle} · ${t.app.name}` };

export default async function NewCustomerPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "customer.create")) {
    return <NoAccess session={session} body={t.customers.errors.notAllowed} />;
  }

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={t.customers.form.newTitle}
          breadcrumb={{ href: "/customers", label: t.customers.title }}
        />
        <CustomerForm initial={{}} cancelHref="/customers" />
      </main>
    </AppShell>
  );
}
