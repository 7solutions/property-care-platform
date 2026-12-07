import { AppShell } from "@/components/layout/app-shell";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";

const t = getMessages();

export default async function DashboardPage() {
  const { access, session } = await requirePortalPage();

  if (access === "denied") {
    return (
      <AppShell session={session} showNav={false}>
        <main className="p-8">
          <section className="flex flex-col gap-2 rounded-lg bg-surface-raised p-5">
            <h1 className="text-heading-md text-ink">{t.auth.noAccess.title}</h1>
            <p className="text-body text-ink-secondary">{t.auth.noAccess.body}</p>
          </section>
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <h1 className="text-heading-lg text-ink">{t.dashboard.title}</h1>
        <section className="rounded-lg bg-surface-raised p-5">
          <p className="text-body text-ink-muted">{t.dashboard.empty}</p>
        </section>
      </main>
    </AppShell>
  );
}
