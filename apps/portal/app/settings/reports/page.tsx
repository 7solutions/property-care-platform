import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { Card } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { ReportSettingsForm } from "./settings-form";

const t = getMessages();
const s = t.reportSettings;

export const metadata: Metadata = { title: `${s.title} · ${t.app.name}` };

/** Report settings (AP-45): office staff see them, admins change them. */
export default async function ReportSettingsPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={s.errors.notAllowed} />;
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant")
    .select("settings")
    .maybeSingle<{ settings: { autoPublishCleanReports?: boolean } | null }>();
  if (error) console.error("Tenant settings failed", error.message);

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={s.title} detail={s.subtitle} />
        <Card className="max-w-3xl">
          <ReportSettingsForm
            autoPublish={data?.settings?.autoPublishCleanReports === true}
            canManage={canAct(session, "settings.manage")}
          />
        </Card>
      </main>
    </AppShell>
  );
}
