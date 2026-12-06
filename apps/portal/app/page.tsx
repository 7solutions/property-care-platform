import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { portalAccess } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { format, getMessages } from "@/lib/i18n";
import { signOut } from "./login/actions";

const t = getMessages();

export default async function DashboardPage() {
  const session = await getSession();
  const access = portalAccess(session);
  if (access === "login") redirect("/login");

  const header = (
    <header className="flex items-center justify-between gap-4 border-b border-line bg-surface-raised px-8 py-3">
      <Logo />
      <div className="flex items-center gap-4">
        {session?.email ? (
          <span className="text-body-sm text-ink-muted">
            {format(t.auth.signedInAs, { email: session.email })}
          </span>
        ) : null}
        <form action={signOut}>
          <Button type="submit" variant="secondary">
            {t.auth.logout}
          </Button>
        </form>
      </div>
    </header>
  );

  if (access === "denied") {
    return (
      <div className="min-h-screen bg-surface">
        {header}
        <main className="p-8">
          <section className="flex flex-col gap-2 rounded-lg bg-surface-raised p-5">
            <h1 className="text-heading-md text-ink">{t.auth.noAccess.title}</h1>
            <p className="text-body text-ink-secondary">{t.auth.noAccess.body}</p>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface">
      {header}
      <main className="flex flex-col gap-6 p-8">
        <h1 className="text-heading-lg text-ink">{t.dashboard.title}</h1>
        <section className="rounded-lg bg-surface-raised p-5">
          <p className="text-body text-ink-muted">{t.dashboard.empty}</p>
        </section>
      </main>
    </div>
  );
}
