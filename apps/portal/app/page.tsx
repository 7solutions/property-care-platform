import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { UrgentAlertsList } from "@/components/field/urgent-alerts";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";

const t = getMessages();

export default async function DashboardPage() {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={t.dashboard.title} />
        {canAct(session, "workOrder.view") ? <UrgentAlertsList /> : null}
        <section className="rounded-lg bg-surface-raised p-5">
          <p className="text-body text-ink-muted">{t.dashboard.empty}</p>
        </section>
      </main>
    </AppShell>
  );
}
