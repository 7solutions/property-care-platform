import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listPackages } from "@/lib/catalog/data";
import { contractFormValues, getContract } from "@/lib/contracts/data";
import { getMessages } from "@/lib/i18n";
import { ContractForm, type PackageOption } from "../../contract-form";

const t = getMessages();
const c = t.contracts;

export const metadata: Metadata = { title: `${c.form.editTitle} · ${t.app.name}` };

/** Edit a draft (office), or the terms of an active contract (admins). Ended: read only. */
export default async function EditContractPage(props: PageProps<"/contracts/[id]/edit">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  const id = z.uuid().safeParse((await props.params).id);
  if (!id.success) notFound();
  const contract = await getContract(id.data);
  if (!contract) notFound();

  const termsOnly = contract.status !== "draft";
  const allowed =
    contract.effectiveStatus !== "ended" &&
    canAct(session, termsOnly ? "contract.manage" : "contract.draft");
  if (!allowed) return <NoAccess session={session} body={c.errors.notAllowed} />;

  const packages: PackageOption[] = termsOnly ? [] : await listPackages({ activeOnly: true });
  // A draft keeps showing its package even if it was retired since (saving then asks for another).
  if (!termsOnly && !packages.some((pkg) => pkg.id === contract.package_id)) {
    packages.unshift({
      id: contract.package_id,
      name: contract.package_name,
      price_cents: contract.price_cents,
      currency: contract.currency,
    });
  }
  const label = `${contract.property?.name ?? ""} · ${contract.customer?.name ?? ""}`;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={c.form.editTitle}
          breadcrumb={{
            href: `/contracts/${contract.id}`,
            label: contract.property?.name ?? c.title,
          }}
        />
        <ContractForm
          initial={contractFormValues(contract)}
          packages={packages}
          properties={[]}
          fixedProperty={{ id: contract.property_id, label }}
          edit={{ id: contract.id, updatedAt: contract.updated_at, termsOnly }}
          canSetPrice={canAct(session, "contract.manage")}
          cancelHref={`/contracts/${contract.id}`}
        />
      </main>
    </AppShell>
  );
}
