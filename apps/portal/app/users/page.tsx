import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { canAct, canResetSecondFactor } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { loadFailed } from "@/lib/data/load-error";
import { formatDateTime } from "@/lib/format";
import { getMessages } from "@/lib/i18n";
import { StaffError, listStaff, type StaffRow } from "@/lib/staff/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { activeAdminCount } from "@/lib/users/admins";
import { InviteForm } from "./invite-form";
import { ResetControl } from "./reset-control";
import { StaffRowActions } from "./staff-row-actions";

const t = getMessages();

export const metadata: Metadata = { title: `${t.users.title} · ${t.app.name}` };

type FactorStatus = "set" | "notSet" | "unknown";

/**
 * "Korisnici": staff of the admin's tenant (AP-112). Admins invite staff, change roles, remove
 * staff and resend invites (decided 2026-12-08); the list and every change go through the
 * database with the admin's own token.
 */
export default async function UsersPage(props: PageProps<"/users">) {
  const { access, session } = await requirePortalPage();

  if (access === "denied" || !canAct(session, "staff.manage")) {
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

  const showRemoved = (await props.searchParams).removed === "1";
  let staff: StaffRow[];
  try {
    staff = await listStaff({ supabase: await createClient(), session });
  } catch (error) {
    if (error instanceof StaffError) loadFailed("Staff list", { message: error.code });
    throw error;
  }
  const activeAdmins = activeAdminCount(staff);
  const shown = staff
    .filter((row) => showRemoved || row.status !== "removed")
    .sort((a, b) => a.fullName.localeCompare(b.fullName, "bs"));

  // Two-factor status comes from Supabase's admin API, only for the rows the database returned.
  const admin = createAdminClient();
  const factors = await Promise.all(
    shown.map(async (row): Promise<FactorStatus> => {
      if (row.status !== "active") return "notSet";
      const { data, error } = await admin.auth.admin.mfa.listFactors({ userId: row.id });
      if (error) return "unknown";
      return data.factors.some((f) => f.status === "verified") ? "set" : "notSet";
    }),
  );

  const columns = t.users.columns;
  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-heading-lg text-ink">{t.users.title}</h1>
          <p className="text-body text-ink-muted">{t.users.subtitle}</p>
        </header>
        {activeAdmins < 2 ? (
          <section
            role="status"
            className="flex flex-col gap-1 rounded-lg border border-warning-line bg-warning-soft p-4"
          >
            <h2 className="text-label text-ink">{t.users.singleAdmin.title}</h2>
            <p className="text-body-sm text-ink-secondary">{t.users.singleAdmin.body}</p>
          </section>
        ) : null}

        <InviteForm />

        <div className="flex justify-end">
          <Link
            href={showRemoved ? "/users" : "/users?removed=1"}
            className="text-body-sm text-link underline-offset-4 hover:underline"
          >
            {showRemoved ? t.users.staff.hideRemoved : t.users.staff.showRemoved}
          </Link>
        </div>

        <section className="overflow-x-auto rounded-lg bg-surface-raised">
          {shown.length === 0 ? (
            <p className="p-5 text-body text-ink-muted">{t.users.empty}</p>
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line text-label text-ink-muted">
                  {[
                    columns.name,
                    columns.email,
                    columns.role,
                    columns.status,
                    columns.lastLogin,
                    columns.secondFactor,
                  ].map((label) => (
                    <th key={label} scope="col" className="px-5 py-3">
                      {label}
                    </th>
                  ))}
                  <th scope="col" className="px-5 py-3 text-right">
                    <span className="sr-only">{columns.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row, index) => {
                  const factor = factors[index] ?? "unknown";
                  const isSelf = row.id === session.userId;
                  const removed = row.status === "removed";
                  return (
                    <tr key={row.id} className="border-b border-line align-top last:border-b-0">
                      <td className="px-5 py-3 text-body text-ink">
                        {row.fullName}
                        {isSelf ? <span className="text-ink-muted"> ({t.users.you})</span> : null}
                      </td>
                      <td className="px-5 py-3 text-body text-ink-secondary">{row.email}</td>
                      <td className="px-5 py-3 text-body text-ink-secondary">
                        {t.users.roles[row.role]}
                      </td>
                      <td className="px-5 py-3 text-body text-ink-secondary">
                        {t.users.staff.status[row.status]}
                      </td>
                      <td className="px-5 py-3 text-body text-ink-secondary">
                        {row.lastSignInAt ? formatDateTime(row.lastSignInAt) : t.users.staff.never}
                      </td>
                      <td
                        className={
                          removed
                            ? "px-5 py-3 text-body text-ink-muted"
                            : factor === "set"
                              ? "px-5 py-3 text-body text-success"
                              : "px-5 py-3 text-body text-warning"
                        }
                      >
                        {removed ? "–" : t.users.status[factor]}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="flex flex-col items-end gap-2">
                          {!isSelf && !removed ? (
                            <StaffRowActions
                              member={{
                                id: row.id,
                                fullName: row.fullName,
                                role: row.role,
                                status: row.status,
                              }}
                              activeAdmins={activeAdmins}
                            />
                          ) : null}
                          {factor === "set" && !removed && canResetSecondFactor(session, row.id) ? (
                            <ResetControl profileId={row.id} name={row.fullName} />
                          ) : null}
                        </div>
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
