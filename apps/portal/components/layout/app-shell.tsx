import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import type { Session } from "@/lib/auth/access";
import { format, getMessages } from "@/lib/i18n";
import { SignOutButton } from "./sign-out-button";

const t = getMessages();

/** Header with navigation for portal pages. The users page is listed for admins only. */
export function AppShell({
  session,
  showNav,
  children,
}: {
  session: Session;
  showNav: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-surface">
      <header className="flex items-center justify-between gap-4 border-b border-line bg-surface-raised px-8 py-3">
        <div className="flex items-center gap-8">
          <Logo />
          {showNav ? (
            <nav aria-label={t.nav.label} className="flex items-center gap-1">
              <Link
                href="/"
                className="rounded-md px-3 py-2 text-label text-ink hover:bg-surface-sunken"
              >
                {t.nav.dashboard}
              </Link>
              {session.staffRole === "admin" ? (
                <Link
                  href="/users"
                  className="rounded-md px-3 py-2 text-label text-ink hover:bg-surface-sunken"
                >
                  {t.nav.users}
                </Link>
              ) : null}
            </nav>
          ) : null}
        </div>
        <div className="flex items-center gap-4">
          {session.email ? (
            <span className="text-body-sm text-ink-muted">
              {format(t.auth.signedInAs, { email: session.email })}
            </span>
          ) : null}
          <SignOutButton label={t.auth.logout} />
        </div>
      </header>
      {children}
    </div>
  );
}
