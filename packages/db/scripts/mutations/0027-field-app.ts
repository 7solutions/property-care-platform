import type { MutationSet } from "../mutate";

/** Migration 0027: technician access on, access details only through the audited function. */
const set: MutationSet = {
  migration: "0027_field_app_technician_access",
  tests: [
    "test/field-app.test.ts",
    "test/privileges.test.ts",
    "test/work-orders.test.ts",
    "test/staff.test.ts",
    "test/reports.test.ts",
  ],
  mutations: [
    {
      name: "access read without audit",
      search:
        "  PERFORM app.write_audit(o.tenant_id, 'property_access', a.id, 'read', NULL,\n    jsonb_build_object('work_order_id', o.id, 'property_id', o.property_id));\n",
      replace: "",
    },
    {
      name: "completed orders open",
      search: "w.status IN ('scheduled', 'in_progress')",
      replace: "w.status IN ('scheduled', 'in_progress', 'completed')",
    },
    {
      name: "technician_id check dropped",
      search: "     AND w.technician_id = auth.uid()\n",
      replace: "",
    },
    {
      name: "office allowed",
      search: "AND app.staff_role() = 'technician'",
      replace: "AND app.staff_role() IS NOT NULL",
    },
    {
      name: "policy keeps technician read",
      search: "in ('admin', 'dispatcher'));",
      replace: "in ('admin', 'dispatcher', 'technician'));",
    },
    { name: "switch still off", search: "  SELECT true\n", replace: "  SELECT false\n" },
    {
      name: "has_access ignores the open check",
      search: "(app.order_access_row(app.open_assigned_order(p_id))).id",
      replace: "(app.order_access_row((SELECT w FROM public.work_order w WHERE w.id = p_id))).id",
    },
    {
      name: "functions granted to anon",
      search: "TO authenticated;",
      replace: "TO authenticated, anon;",
    },
    {
      name: "role without aal2",
      search: "AND app.staff_role() = 'technician'",
      replace:
        "AND (SELECT p.role::text FROM public.profiles p WHERE p.id = auth.uid()) = 'technician'",
    },
    { name: "deleted orders open", search: "     AND w.deleted_at IS NULL\n", replace: "" },
    { name: "deleted access rows", search: "     AND a.deleted_at IS NULL\n", replace: "" },
    {
      name: "empty access rows count",
      search:
        "     AND coalesce(a.key_location, a.door_code, a.alarm_code, a.neighbour_name, a.neighbour_phone, a.notes) IS NOT NULL\n",
      replace: "",
    },
    {
      name: "helper revoke dropped",
      search:
        "REVOKE ALL ON FUNCTION app.open_assigned_order(uuid) FROM public, anon, authenticated, service_role;\n",
      replace: "",
    },
    {
      name: "tenant check dropped",
      search: "     AND w.tenant_id = app.tenant_id()\n",
      replace: "",
    },
    {
      name: "access row of another tenant",
      search: "     AND a.tenant_id = p_order.tenant_id\n",
      replace: "",
    },
  ],
};

export default set;
