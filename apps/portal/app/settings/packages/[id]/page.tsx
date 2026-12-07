import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getPackage, packageFormValues } from "@/lib/catalog/data";
import { getMessages } from "@/lib/i18n";
import { PackageForm } from "../package-form";

const t = getMessages();
const k = t.packages;

export const metadata: Metadata = { title: `${k.form.editTitle} · ${t.app.name}` };

export default async function EditPackagePage(props: PageProps<"/settings/packages/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "package.manage")) {
    return <NoAccess session={session} body={k.errors.notAllowed} />;
  }
  const id = z.uuid().safeParse((await props.params).id);
  const pkg = id.success ? await getPackage(id.data) : null;
  if (!pkg) notFound();
  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={k.form.editTitle}
          breadcrumb={{ href: "/settings/packages", label: k.title }}
        />
        <PackageForm
          initial={packageFormValues(pkg)}
          edit={{ id: pkg.id, updatedAt: pkg.updated_at }}
        />
      </main>
    </AppShell>
  );
}
