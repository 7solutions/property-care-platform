import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { Card } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { readTenantPhones } from "@/lib/field/office";
import { getMessages } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { FieldSettingsForm } from "./settings-form";

const t = getMessages();
const s = t.fieldSettings;

export const metadata: Metadata = { title: `${s.title} · ${t.app.name}` };

/** Field app settings: the office phone. Office staff see it, admins change it. */
export default async function FieldSettingsPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={s.errors.notAllowed} />;
  }
  let office: string | null = null;
  let failed = false;
  try {
    office = (await readTenantPhones(await createClient())).office;
  } catch {
    failed = true;
  }

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={s.title} detail={s.subtitle} />
        <Card className="max-w-3xl">
          {failed ? (
            <p role="alert" className="text-body-sm text-danger">
              {s.errors.load}
            </p>
          ) : (
            <FieldSettingsForm
              officePhone={office}
              canManage={canAct(session, "settings.manage")}
            />
          )}
        </Card>
      </main>
    </AppShell>
  );
}
