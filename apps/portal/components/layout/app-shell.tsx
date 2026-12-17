import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { UrgentAlertsBanner } from "@/components/field/urgent-alerts";
import { canAct, type Session } from "@/lib/auth/access";
import { getMessages } from "@/lib/i18n";
import { NavLink } from "./nav-link";
import { SignOutButton } from "./sign-out-button";

const t = getMessages();

/**
 * Portal layout from the admin portal mockup: side navigation (nav-width) on surface-raised and
 * fluid content on surface. On a tablet in portrait the navigation sits above the content.
 * Items appear as their modules are built; the users page is listed for admins only.
 */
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
    <div className="flex min-h-screen flex-col bg-surface md:flex-row">
      <aside className="flex flex-col gap-4 border-b border-line bg-surface-raised p-4 md:sticky md:top-0 md:h-screen md:w-nav-width md:shrink-0 md:border-r md:border-b-0">
        <div className="px-2 pt-1 pb-2">
          <Logo />
        </div>
        {showNav ? (
          <nav aria-label={t.nav.label} className="flex flex-row flex-wrap gap-1 md:flex-col">
            <NavLink href="/">{t.nav.dashboard}</NavLink>
            <NavLink href="/customers">{t.nav.customers}</NavLink>
            <NavLink href="/properties">{t.nav.properties}</NavLink>
            {canAct(session, "workOrder.view") ? (
              <>
                <NavLink href="/schedule">{t.nav.schedule}</NavLink>
                <NavLink href="/work-orders">{t.nav.workOrders}</NavLink>
              </>
            ) : null}
            {canAct(session, "quote.prepare") ? (
              <NavLink href="/quotes">{t.nav.quotes}</NavLink>
            ) : null}
            {canAct(session, "contract.view") ? (
              <>
                <NavLink href="/contracts">{t.nav.contracts}</NavLink>
                <NavLink href="/settings/packages">{t.nav.packages}</NavLink>
                <NavLink href="/settings/price-list">{t.nav.priceList}</NavLink>
                <NavLink href="/settings/checklists">{t.nav.checklists}</NavLink>
                <NavLink href="/settings/reports">{t.nav.reportSettings}</NavLink>
                <NavLink href="/settings/field">{t.nav.fieldSettings}</NavLink>
              </>
            ) : null}
            {session.staffRole === "admin" ? <NavLink href="/users">{t.nav.users}</NavLink> : null}
            {canAct(session, "jobs.view") ? (
              <NavLink href="/settings/jobs">{t.nav.jobs}</NavLink>
            ) : null}
          </nav>
        ) : null}
        <div className="flex flex-col gap-2 px-2 md:mt-auto">
          {session.email ? (
            <span className="truncate text-caption text-ink-muted" title={session.email}>
              {session.email}
            </span>
          ) : null}
          <SignOutButton label={t.auth.logout} />
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        {/* Urgent findings from the field (FA-32): office staff, on every page. */}
        {showNav && canAct(session, "workOrder.view") ? <UrgentAlertsBanner /> : null}
        {children}
      </div>
    </div>
  );
}
