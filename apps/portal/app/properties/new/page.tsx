import type { Metadata } from "next";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listAreas } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { listCustomerOptions } from "@/lib/properties/data";
import { PropertyForm } from "../property-form";

const t = getMessages();
const p = t.properties;

export const metadata: Metadata = { title: `${p.form.newTitle} · ${t.app.name}` };

/** New property; from a customer's page the customer is chosen already (?customer=). */
export default async function NewPropertyPage(props: PageProps<"/properties/new">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "property.create")) {
    return <NoAccess session={session} body={p.errors.notAllowed} />;
  }

  const [customers, areas] = await Promise.all([listCustomerOptions(), listAreas()]);
  const requested = z.uuid().safeParse((await props.searchParams).customer);
  const preselected =
    requested.success && customers.some((c) => c.id === requested.data) ? requested.data : "";
  const back = preselected ? `/customers/${preselected}` : "/properties";

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={p.form.newTitle} breadcrumb={{ href: "/properties", label: p.title }} />
        <PropertyForm
          initial={{ customerId: preselected, features: [] }}
          customers={customers}
          areas={areas.filter((area) => area.active)}
          cancelHref={back}
        />
      </main>
    </AppShell>
  );
}
