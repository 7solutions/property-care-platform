/**
 * Active admins: admins with a password and a verified TOTP factor who are not removed (status
 * "active", as public.staff_list reports it; banned accounts are removed ones). The same admins the
 * database's last-admin rule counts (decided 2026-12-08). Every tenant should keep at least two
 * (decided 2026-12-07, docs/runbook.md): the users page warns below two, and the confirmation of a
 * role change or removal warns when it would leave fewer than two. It does not refuse.
 */
export function activeAdminCount(rows: readonly { role: string; status: string }[]): number {
  return rows.filter((row) => row.role === "admin" && row.status === "active").length;
}
