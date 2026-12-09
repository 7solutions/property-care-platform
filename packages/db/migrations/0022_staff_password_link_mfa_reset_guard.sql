-- Password link for staff who opened the invite link but never set a password, and a check of the
-- two-factor reset before any factor is deleted (decisions of 2026-12-08).

-- 1. Signed in (the invite link was opened) but no password, and not banned. Supabase refuses a new
--    invite to such an account; a recovery link lets them choose a password.
CREATE FUNCTION app.needs_password(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM auth.users u
     WHERE u.id = p_user_id
       AND u.last_sign_in_at IS NOT NULL
       AND coalesce(u.encrypted_password, '') = ''
       AND (u.banned_until IS NULL OR u.banned_until <= now())
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.needs_password(uuid) FROM public;
--> statement-breakpoint

-- 2. Which staff of the admin's tenant need a password link (ids only; admins at aal2 only).
--    Technicians are left out while technician access is switched off.
CREATE FUNCTION public.staff_needing_password() RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id
    FROM public.profiles p
   WHERE app.staff_role() = 'admin'
     AND p.tenant_id = app.tenant_id()
     AND p.role IS NOT NULL
     AND p.deleted_at IS NULL
     AND NOT (p.role = 'technician' AND NOT app.technician_access_enabled())
     AND app.needs_password(p.id)
$$;
--> statement-breakpoint

-- 3. Before the server sends the link: the admin's own token decides, the request is audited, and
--    the account's email comes from the database, never from the client.
CREATE FUNCTION public.request_password_link(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := app.require_staff_admin();
  target public.profiles;
  v_email text;
BEGIN
  IF p_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot send yourself a password link' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles p
   WHERE p.id = p_id AND p.tenant_id = v_tenant AND p.role IS NOT NULL AND p.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff member not found' USING ERRCODE = 'P0002';
  END IF;
  IF (target.role = 'technician' AND NOT app.technician_access_enabled())
     OR NOT app.needs_password(p_id) THEN
    RAISE EXCEPTION 'This staff member does not need a password link' USING ERRCODE = '55000';
  END IF;
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = p_id;
  PERFORM app.write_audit(v_tenant, 'profiles', p_id, 'update', NULL,
    jsonb_build_object('password_link_requested', true));
  RETURN v_email;
END
$$;
--> statement-breakpoint

-- 4. Two-factor reset, checked with the admin's own token before the server deletes any factor:
--    never one's own, and only by an active admin (password and verified TOTP), so the admin doing
--    it remains a working admin. Returns the target's name for the confirmation.
CREATE FUNCTION public.authorize_mfa_reset(p_target uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := app.require_staff_admin();
  v_name text;
BEGIN
  IF p_target = auth.uid() THEN
    RAISE EXCEPTION 'An admin cannot reset their own two-factor login' USING ERRCODE = '42501';
  END IF;
  IF NOT app.staff_access_ready(auth.uid()) THEN
    RAISE EXCEPTION 'Only an active admin can reset two-factor login' USING ERRCODE = '42501';
  END IF;
  SELECT p.full_name INTO v_name FROM public.profiles p
   WHERE p.id = p_target AND p.tenant_id = v_tenant AND p.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff member not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_name;
END
$$;
--> statement-breakpoint

-- 5. The audit step after the deletion (service role) checks the same: the actor is an active admin.
CREATE OR REPLACE FUNCTION app.log_mfa_reset(p_target_profile_id uuid, p_actor_id uuid, p_factor_ids uuid[])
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
  IF v_tenant_id IS NULL OR NOT app.staff_access_ready(p_actor_id) THEN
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

REVOKE ALL ON FUNCTION public.staff_needing_password(), public.request_password_link(uuid),
  public.authorize_mfa_reset(uuid)
  FROM public, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_needing_password(), public.request_password_link(uuid),
  public.authorize_mfa_reset(uuid)
  TO authenticated;
