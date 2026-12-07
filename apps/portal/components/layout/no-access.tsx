import type { Session } from "@/lib/auth/access";
import { getMessages } from "@/lib/i18n";
import { AppShell } from "./app-shell";

const t = getMessages();

/** Shown to signed-in users who are not office staff, or lack the permission for a page. */
export function NoAccess({ session, body }: { session: Session; body?: string }) {
  return (
    <AppShell session={session} showNav={false}>
      <main className="p-8">
        <section className="flex flex-col gap-2 rounded-lg bg-surface-raised p-5">
          <h1 className="text-heading-md text-ink">{t.auth.noAccess.title}</h1>
          <p className="text-body text-ink-secondary">{body ?? t.auth.noAccess.body}</p>
        </section>
      </main>
    </AppShell>
  );
}
