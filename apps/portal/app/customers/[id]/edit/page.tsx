import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { customerFormValues, getCustomer } from "@/lib/customers/data";
import { getMessages } from "@/lib/i18n";
import { CustomerForm } from "../../customer-form";

const t = getMessages();

export const metadata: Metadata = { title: `${t.customers.form.editTitle} · ${t.app.name}` };

export default async function EditCustomerPage(props: PageProps<"/customers/[id]/edit">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "customer.update")) {
    return <NoAccess session={session} body={t.customers.errors.notAllowed} />;
  }

  const id = z.uuid().safeParse((await props.params).id);
  const customer = id.success ? await getCustomer(id.data) : null;
  if (!customer || customer.deleted_at) notFound();

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={t.customers.form.editTitle}
          breadcrumb={{ href: `/customers/${customer.id}`, label: customer.name }}
        />
        <CustomerForm
          initial={customerFormValues(customer)}
          edit={{ id: customer.id, updatedAt: customer.updated_at }}
          cancelHref={`/customers/${customer.id}`}
        />
      </main>
    </AppShell>
  );
}
