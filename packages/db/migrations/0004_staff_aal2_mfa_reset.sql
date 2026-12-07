-- Two-factor login for staff (docs/fsd.md §9, AP-112).

-- 1. Staff access requires a two-factor session. Every policy and trigger that grants
--    something through the staff role calls app.staff_role(), so it returns the role only
--    when the token's assurance level is aal2 (Supabase MFA). Without it, staff are
--    ordinary users: they still see and edit their own profile (needed to log in and
--    enroll). Owner and member access (app.is_customer_member) does not use the staff
--    role and stays available at aal1.
CREATE OR REPLACE FUNCTION app.staff_role() RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT CASE
    WHEN auth.jwt() ->> 'aal' = 'aal2' THEN nullif(auth.jwt() ->> 'staff_role', '')
  END
$$;
--> statement-breakpoint

-- 2. Audit trail for a two-factor reset. Supabase's admin API deletes the factors (the
--    auth schema is managed by Supabase); trusted server code then records it here.
--    Only the service role may call this. It checks again that the actor is an active
--    admin of the target's tenant and is not resetting their own factors.
CREATE FUNCTION app.log_mfa_reset(p_target_profile_id uuid, p_actor_id uuid, p_factor_ids uuid[])
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant_id uuid;
  v_audit_id uuid;
BEGIN
  IF p_actor_id IS NULL OR p_target_profile_id IS NULL THEN
    RAISE EXCEPTION 'Actor and target are required' USING ERRCODE = '22004';
  END IF;
  IF coalesce(cardinality(p_factor_ids), 0) = 0 THEN
    RAISE EXCEPTION 'At least one reset factor is required' USING ERRCODE = '22023';
  END IF;
  IF p_actor_id = p_target_profile_id THEN
    RAISE EXCEPTION 'An admin cannot reset their own two-factor login' USING ERRCODE = '42501';
  END IF;

  SELECT a.tenant_id INTO v_tenant_id
  FROM public.profiles a
  WHERE a.id = p_actor_id AND a.role = 'admin' AND a.deleted_at IS NULL;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Only an active admin can reset two-factor login' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles t WHERE t.id = p_target_profile_id AND t.tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'The user must be in the same tenant as the admin' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.audit_log (tenant_id, actor_id, object_type, object_id, action, old_values, new_values)
  VALUES (
    v_tenant_id, p_actor_id, 'profiles', p_target_profile_id, 'update',
    jsonb_build_object('mfa_factor_ids', to_jsonb(p_factor_ids)),
    jsonb_build_object('mfa_reset', true)
  )
  RETURNING id INTO v_audit_id;
  RETURN v_audit_id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.log_mfa_reset(uuid, uuid, uuid[]) FROM public, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.log_mfa_reset(uuid, uuid, uuid[]) TO service_role;
--> statement-breakpoint

-- 3. API entry point: the Supabase API exposes only the public schema, and app stays private.
--    SECURITY INVOKER, so the caller also needs EXECUTE on app.log_mfa_reset; only the service
--    role has it. Supabase grants new public functions to anon and authenticated by default.
CREATE FUNCTION public.log_mfa_reset(p_target_profile_id uuid, p_actor_id uuid, p_factor_ids uuid[])
RETURNS uuid
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT app.log_mfa_reset(p_target_profile_id, p_actor_id, p_factor_ids) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.log_mfa_reset(uuid, uuid, uuid[]) FROM public, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.log_mfa_reset(uuid, uuid, uuid[]) TO service_role;
