import type { Metadata } from "next";
import { isStaffRole, type StaffRole } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { canResetSecondFactor } from "@/lib/auth/access";
import { loadFailed } from "@/lib/data/load-error";
import { hasSingleAdmin } from "@/lib/users/admins";
import { requirePortalPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { ResetControl } from "./reset-control";

const t = getMessages();

export const metadata: Metadata = { title: `${t.users.title} · ${t.app.name}` };

type StaffRow = { id: string; full_name: string; email: string; role: StaffRole };
type FactorStatus = "set" | "notSet" | "unknown";

/** Staff of the admin's tenant and whether their two-factor login is set up (AP-112). */
export default async function UsersPage() {
  const { access, session } = await requirePortalPage();

  if (access === "denied" || session.staffRole !== "admin") {
    return (
      <AppShell session={session} showNav={access === "allowed"}>
        <main className="p-8">
          <section className="flex flex-col gap-2 rounded-lg bg-surface-raised p-5">
            <h1 className="text-heading-md text-ink">{t.auth.noAccess.title}</h1>
            <p className="text-body text-ink-secondary">{t.users.reset.errors.notAllowed}</p>
          </section>
        </main>
      </AppShell>
    );
  }

  // RLS: an admin at aal2 sees the profiles of their own tenant.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, email, role")
    .not("role", "is", null)
    .is("deleted_at", null)
    .order("full_name");
  if (error) loadFailed("Staff list", error);
  const staff = (data ?? []).filter((row): row is StaffRow => isStaffRole(row.role));

  // Factor status comes from Supabase's admin API, only for the profiles RLS returned.
  const admin = createAdminClient();
  const statuses = await Promise.all(
    staff.map(async (row): Promise<FactorStatus> => {
      const { data: factors, error } = await admin.auth.admin.mfa.listFactors({ userId: row.id });
      if (error) return "unknown";
      return factors.factors.some((f) => f.status === "verified") ? "set" : "notSet";
    }),
  );

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-heading-lg text-ink">{t.users.title}</h1>
          <p className="text-body text-ink-muted">{t.users.subtitle}</p>
        </header>
        {hasSingleAdmin(staff) ? (
          <section
            role="status"
            className="flex flex-col gap-1 rounded-lg border border-warning-line bg-warning-soft p-4"
          >
            <h2 className="text-label text-ink">{t.users.singleAdmin.title}</h2>
            <p className="text-body-sm text-ink-secondary">{t.users.singleAdmin.body}</p>
          </section>
        ) : null}
        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {staff.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{t.users.empty}</p>
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line text-label text-ink-muted">
                  <th scope="col" className="px-5 py-3">
                    {t.users.columns.name}
                  </th>
                  <th scope="col" className="px-5 py-3">
                    {t.users.columns.email}
                  </th>
                  <th scope="col" className="px-5 py-3">
                    {t.users.columns.role}
                  </th>
                  <th scope="col" className="px-5 py-3">
                    {t.users.columns.secondFactor}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    <span className="sr-only">{t.users.columns.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {staff.map((row, index) => {
                  const status = statuses[index] ?? "unknown";
                  const isSelf = row.id === session.userId;
                  return (
                    <tr key={row.id} className="border-b border-line align-top last:border-b-0">
                      <td className="px-5 py-3 text-body text-ink">
                        {row.full_name}
                        {isSelf ? <span className="text-ink-muted"> ({t.users.you})</span> : null}
                      </td>
                      <td className="px-5 py-3 text-body text-ink-secondary">{row.email}</td>
                      <td className="px-5 py-3 text-body text-ink-secondary">
                        {t.users.roles[row.role]}
                      </td>
                      <td
                        className={
                          status === "set"
                            ? "px-5 py-3 text-body text-success"
                            : "px-5 py-3 text-body text-warning"
                        }
                      >
                        {t.users.status[status]}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {status === "set" && canResetSecondFactor(session, row.id) ? (
                          <ResetControl profileId={row.id} name={row.full_name} />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </AppShell>
  );
}
