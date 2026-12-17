import type { MutationSet } from "../mutate";

/**
 * Migration 0034, technician profile: the own name, phone, app language and notifications only
 * through update_my_profile (validated, name and phone audited), no direct profile writes, and
 * the password change attempts kept and limited for the service role.
 */
const set: MutationSet = {
  migration: "0034_technician_profile",
  tests: ["test/technician-profile.test.ts", "test/privileges.test.ts"],
  mutations: [
    // Grants.
    {
      name: "grants: users keep the direct column updates",
      search:
        "REVOKE UPDATE (full_name, phone, language, updated_at) ON TABLE public.profiles FROM authenticated;",
      replace: "SELECT 1;",
    },
    {
      name: "grants: users may write the attempts",
      search: "GRANT SELECT ON TABLE public.password_change_attempt TO service_role;",
      replace:
        "GRANT SELECT ON TABLE public.password_change_attempt TO service_role;\nGRANT INSERT, DELETE ON TABLE public.password_change_attempt TO authenticated;",
    },
    {
      name: "grants: the service role may change its own profile through the function",
      search: "GRANT EXECUTE ON FUNCTION public.update_my_profile(jsonb) TO authenticated;",
      replace:
        "GRANT EXECUTE ON FUNCTION public.update_my_profile(jsonb) TO authenticated, service_role;",
    },
    {
      name: "grants: users may record password attempts",
      search:
        "GRANT EXECUTE ON FUNCTION public.password_change_allowed(uuid), public.record_password_change(uuid, boolean)\n  TO service_role;",
      replace:
        "GRANT EXECUTE ON FUNCTION public.password_change_allowed(uuid), public.record_password_change(uuid, boolean)\n  TO service_role, authenticated;",
    },
    // Who may change the own profile.
    {
      name: "own profile: staff without two-factor login may change it",
      search: "IF NOT FOUND OR (current.role IS NOT NULL AND app.staff_role() IS NULL) THEN",
      replace: "IF NOT FOUND THEN",
    },
    // Not a mutation: "deleted_at IS NULL" in update_my_profile is a second guard only.
    // app.tenant_id() (0019) is already null for a removed user, so the function refuses
    // before it reads the row, and no test can tell the two apart.
    {
      name: "own profile: the update is not limited to the own row",
      search:
        "     SET full_name = v_name, phone = v_phone, app_language = v_language, push_enabled = v_push\n   WHERE p.id = me;",
      replace:
        "     SET full_name = v_name, phone = v_phone, app_language = v_language, push_enabled = v_push\n   WHERE p.tenant_id = my_tenant;",
    },
    {
      name: "own profile: any key may be sent",
      search: "  IF unknown_key IS NOT NULL THEN",
      replace: "  IF false THEN",
    },
    {
      name: "own profile: an empty change is accepted",
      search: " OR p_changes = '{}'::jsonb THEN",
      replace: " THEN",
    },
    // Validation.
    {
      name: "validation: any name length",
      search: "       OR length(btrim(p_changes ->> 'full_name')) NOT BETWEEN 1 AND 100 THEN",
      replace: "       OR false THEN",
    },
    {
      name: "validation: the name is not trimmed",
      search: "    v_name := btrim(p_changes ->> 'full_name');",
      replace: "    v_name := p_changes ->> 'full_name';",
    },
    {
      name: "validation: any phone",
      search: "      IF v_phone IS NOT NULL AND (",
      replace: "      IF v_phone IS NOT NULL AND false AND (",
    },
    {
      name: "validation: a phone cannot be cleared",
      search: "    IF jsonb_typeof(p_changes -> 'phone') = 'null' THEN\n      v_phone := NULL;",
      replace:
        "    IF jsonb_typeof(p_changes -> 'phone') = 'null' THEN\n      v_phone := current.phone;",
    },
    {
      name: "validation: any language",
      search: "    ELSIF p_changes ->> 'app_language' IN ('bs', 'de', 'en') THEN",
      replace: "    ELSIF true THEN",
    },
    {
      name: "validation: any notification setting",
      search: "    IF jsonb_typeof(p_changes -> 'push_enabled') <> 'boolean' THEN",
      replace: "    IF false THEN",
    },
    // Audit.
    {
      name: "audit: a name change is not audited",
      search:
        "    old_values := old_values || jsonb_build_object('full_name', OLD.full_name);\n    new_values := new_values || jsonb_build_object('full_name', NEW.full_name);",
      replace: "    NULL;",
    },
    {
      name: "audit: a phone change is not audited",
      search:
        "    old_values := old_values || jsonb_build_object('phone', OLD.phone);\n    new_values := new_values || jsonb_build_object('phone', NEW.phone);",
      replace: "    NULL;",
    },
    {
      name: "audit: the trigger is missing",
      search:
        "CREATE TRIGGER audit_profile_contact AFTER UPDATE OF full_name, phone ON public.profiles\nFOR EACH ROW EXECUTE FUNCTION app.audit_profile_contact();",
      replace: "SELECT 1;",
    },
    {
      name: "audit: a password change is not audited",
      search:
        "    PERFORM app.write_audit(user_tenant, 'profiles', p_user, 'update', NULL,\n      jsonb_build_object('password_changed', true));",
      replace: "    NULL;",
    },
    // Password attempts.
    {
      name: "attempts: no limit",
      search: "             AND a.created_at > now() - interval '15 minutes') < 5",
      replace: "             AND a.created_at > now() - interval '15 minutes') < 1000",
    },
    {
      name: "attempts: the limit counts successful ones too",
      search: "           WHERE a.user_id = p_user AND NOT a.succeeded\n",
      replace: "           WHERE a.user_id = p_user\n",
    },
    {
      name: "attempts: old ones count for ever",
      search: "             AND a.created_at > now() - interval '15 minutes') < 5",
      replace: "             AND true) < 5",
    },
    {
      name: "attempts: the limit counts every user",
      search: "           WHERE a.user_id = p_user AND NOT a.succeeded\n",
      replace: "           WHERE NOT a.succeeded\n",
    },
    {
      name: "attempts: old ones are never deleted",
      search:
        "  DELETE FROM public.password_change_attempt a\n   WHERE a.user_id = p_user AND a.created_at < now() - interval '1 day';",
      replace: "  PERFORM 1;",
    },
    {
      name: "attempts: a removed user may record one",
      search: "   WHERE p.id = p_user AND p.deleted_at IS NULL;\n  IF user_tenant IS NULL THEN",
      replace: "   WHERE p.id = p_user;\n  IF user_tenant IS NULL THEN",
    },
  ],
};

export default set;
