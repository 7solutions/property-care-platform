/**
 * Every tenant keeps at least two admins (decided 2026-12-07; docs/runbook.md): true when exactly
 * one active admin is left, so the users page can ask for a second one. With none there is
 * nothing to warn about here (the database keeps at least one).
 */
export function hasSingleAdmin(
  rows: readonly { role: string | null; deleted_at?: string | null }[],
) {
  return rows.filter((row) => row.role === "admin" && !row.deleted_at).length === 1;
}
