import type { Metadata } from "next";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { contractToday, listPropertyOptions } from "@/lib/contracts/data";
import { newContractValues } from "@/lib/contracts/defaults";
import { getMessages } from "@/lib/i18n";
import { ContractForm } from "../contract-form";

const t = getMessages();
const c = t.contracts;

export const metadata: Metadata = { title: `${c.form.newTitle} · ${t.app.name}` };

/** New draft contract; from a property's page the property is chosen already (?property=). */
export default async function NewContractPage(props: PageProps<"/contracts/new">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "contract.draft")) {
    return <NoAccess session={session} body={c.errors.notAllowed} />;
  }

  const [packages, properties] = await Promise.all([
    listPackages({ activeOnly: true }),
    listPropertyOptions(),
  ]);
  const requested = z.uuid().safeParse((await props.searchParams).property);
  const preselected = requested.success
    ? properties.find((property) => property.id === requested.data)
    : undefined;
  const back = preselected ? `/properties/${preselected.id}` : "/contracts";

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={c.form.newTitle} breadcrumb={{ href: "/contracts", label: c.title }} />
        <ContractForm
          initial={newContractValues(preselected?.id ?? "", contractToday())}
          packages={packages}
          properties={properties.map((property) => ({
            id: property.id,
            name: property.name,
            customerName: property.customer?.name ?? "",
          }))}
          fixedProperty={
            preselected
              ? {
                  id: preselected.id,
                  label: `${preselected.name} · ${preselected.customer?.name ?? ""}`,
                }
              : undefined
          }
          canSetPrice={canAct(session, "contract.manage")}
          cancelHref={back}
        />
      </main>
    </AppShell>
  );
}
