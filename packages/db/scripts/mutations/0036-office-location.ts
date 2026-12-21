import type { MutationSet } from "../mutate";

/**
 * Migration 0036, the office location: a tenant setting that only admins of the tenant change
 * (validated, audited, other settings kept), and that every staff member of the tenant reads.
 */
const set: MutationSet = {
  migration: "0036_office_location",
  tests: ["test/office-location.test.ts", "test/privileges.test.ts"],
  mutations: [
    // Grants.
    {
      name: "grants: anonymous visitors may call the functions",
      search:
        "GRANT EXECUTE ON FUNCTION public.set_office_location(numeric, numeric), public.office_location() TO authenticated;",
      replace:
        "GRANT EXECUTE ON FUNCTION public.set_office_location(numeric, numeric), public.office_location() TO authenticated, anon;",
    },
    {
      name: "grants: the public default is kept",
      search:
        "REVOKE ALL ON FUNCTION public.set_office_location(numeric, numeric), public.office_location() FROM public, anon, authenticated, service_role;",
      replace: "SELECT 1;",
    },
    // Who may set it.
    {
      name: "set: dispatchers may set it",
      search: "  IF app.staff_role() IS DISTINCT FROM 'admin' OR app.tenant_id() IS NULL THEN",
      replace:
        "  IF app.staff_role() NOT IN ('admin', 'dispatcher') OR app.tenant_id() IS NULL THEN",
    },
    {
      name: "set: any signed-in user may set it",
      search: "  IF app.staff_role() IS DISTINCT FROM 'admin' OR app.tenant_id() IS NULL THEN",
      replace: "  IF app.tenant_id() IS NULL THEN",
    },
    // Validation.
    {
      name: "set: half a location is accepted",
      search: "  IF (p_latitude IS NULL) <> (p_longitude IS NULL) THEN",
      replace: "  IF false THEN",
    },
    {
      name: "set: any latitude is accepted",
      search:
        "       p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180) THEN",
      replace: "       p_longitude NOT BETWEEN -180 AND 180) THEN",
    },
    {
      name: "set: any longitude is accepted",
      search:
        "       p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180) THEN",
      replace: "       p_latitude NOT BETWEEN -90 AND 90) THEN",
    },
    {
      name: "set: no rounding",
      search:
        "    'latitude', trim_scale(round(p_latitude, 6)), 'longitude', trim_scale(round(p_longitude, 6))) END;",
      replace: "    'latitude', p_latitude, 'longitude', p_longitude) END;",
    },
    // The write.
    {
      name: "set: written to every tenant",
      search:
        "                         ELSE settings || jsonb_build_object('officeLocation', location) END\n   WHERE id = app.tenant_id();",
      replace:
        "                         ELSE settings || jsonb_build_object('officeLocation', location) END;",
    },
    {
      name: "set: the other settings are replaced",
      search:
        "                         ELSE settings || jsonb_build_object('officeLocation', location) END",
      replace: "                         ELSE jsonb_build_object('officeLocation', location) END",
    },
    {
      name: "set: clearing keeps the old location",
      search: "     SET settings = CASE WHEN location IS NULL THEN settings - 'officeLocation'",
      replace: "     SET settings = CASE WHEN location IS NULL THEN settings",
    },
    {
      name: "set: not audited",
      search:
        "  PERFORM app.write_audit(app.tenant_id(), 'tenant', app.tenant_id(), 'update',\n    jsonb_build_object('officeLocation', previous), jsonb_build_object('officeLocation', location));",
      replace: "",
    },
    {
      name: "set: the same location is audited again",
      search: "  IF location IS NOT DISTINCT FROM previous THEN\n    RETURN location;\n  END IF;",
      replace: "",
    },
    // Who may read it.
    {
      name: "read: anyone signed in reads it (owners too)",
      search: "   WHERE t.id = app.tenant_id() AND app.staff_role() IS NOT NULL",
      replace: "   WHERE t.id = app.tenant_id()",
    },
    {
      name: "read: another tenant's location",
      search: "   WHERE t.id = app.tenant_id() AND app.staff_role() IS NOT NULL",
      replace:
        "   WHERE app.staff_role() IS NOT NULL ORDER BY t.settings ? 'officeLocation' DESC LIMIT 1",
    },
  ],
};

export default set;
