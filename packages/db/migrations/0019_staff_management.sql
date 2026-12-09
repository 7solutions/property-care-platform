-- Staff management (docs/fsd.md §3, AP-112; decisions of 2026-12-08).

-- 1. The RLS helpers read the caller's profile, not only the token. A removed profile (or one
--    moved to another tenant) loses access at once, not when its access token expires, and a new
--    role applies at once. The token's tenant must still match the profile's. SECURITY DEFINER,
--    so profiles' own policies (which call these helpers) do not recurse.
CREATE OR REPLACE FUNCTION app.tenant_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.tenant_id
    FROM public.profiles p
   WHERE p.id = auth.uid()
     AND p.deleted_at IS NULL
     AND p.tenant_id = nullif(auth.jwt() ->> 'tenant_id', '')::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.staff_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.role::text
    FROM public.profiles p
   WHERE auth.jwt() ->> 'aal' = 'aal2'
     AND p.id = auth.uid()
     AND p.deleted_at IS NULL
     AND p.tenant_id = nullif(auth.jwt() ->> 'tenant_id', '')::uuid
$$;
--> statement-breakpoint

-- 2. The last-admin rule counts only admins who have signed in at least once and are neither
--    banned nor removed (an invited admin who never accepted cannot keep a tenant running).
CREATE OR REPLACE FUNCTION app.keep_last_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.deleted_at IS NULL AND (
       TG_OP = 'DELETE'
       OR NEW.role IS DISTINCT FROM 'admin'
       OR NEW.deleted_at IS NOT NULL
     ) THEN
    -- Serialise admin changes per tenant so two admins cannot demote each other at once.
    PERFORM pg_advisory_xact_lock(hashtextextended('keep_last_admin:' || OLD.tenant_id::text, 0));
    IF NOT EXISTS (
      SELECT 1
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
       WHERE p.tenant_id = OLD.tenant_id
         AND p.id <> OLD.id
         AND p.role = 'admin'
         AND p.deleted_at IS NULL
         AND u.last_sign_in_at IS NOT NULL
         AND (u.banned_until IS NULL OR u.banned_until <= now())
    ) THEN
      RAISE EXCEPTION 'The last active admin of a tenant cannot be demoted or removed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint

-- 3. Audit: removals (deleted_at) as well as role changes (rule 7).
CREATE OR REPLACE FUNCTION app.audit_profile_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role IS NOT NULL THEN
      PERFORM app.write_audit(NEW.tenant_id, 'profiles', NEW.id, 'insert', NULL, jsonb_build_object('role', NEW.role));
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM app.write_audit(NEW.tenant_id, 'profiles', NEW.id, 'update',
      jsonb_build_object('role', OLD.role), jsonb_build_object('role', NEW.role));
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    PERFORM app.write_audit(NEW.tenant_id, 'profiles', NEW.id, 'update',
      jsonb_build_object('deleted_at', OLD.deleted_at), jsonb_build_object('deleted_at', NEW.deleted_at));
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
DROP TRIGGER audit_profile_role ON public.profiles;
--> statement-breakpoint
CREATE TRIGGER audit_profile_role AFTER INSERT OR UPDATE OF role, deleted_at ON public.profiles
FOR EACH ROW EXECUTE FUNCTION app.audit_profile_role();
--> statement-breakpoint

-- 4. Roles change only through change_staff_role (own-role, open-orders and tenant checks).
REVOKE UPDATE (role) ON TABLE public.profiles FROM authenticated;
--> statement-breakpoint

-- 5. Staff functions. Admins at aal2 only; the tenant always comes from the caller's profile.
CREATE FUNCTION app.require_staff_admin() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  tenant uuid := app.tenant_id();
BEGIN
  IF tenant IS NULL OR app.staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an admin can manage staff' USING ERRCODE = '42501';
  END IF;
  RETURN tenant;
END
$$;
--> statement-breakpoint
-- Open work orders of a technician: those that still need someone to go there.
CREATE FUNCTION app.technician_open_orders(p_technician_id uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*)::integer
    FROM public.work_order w
   WHERE w.technician_id = p_technician_id
     AND w.status IN ('draft', 'scheduled', 'in_progress')
     AND w.deleted_at IS NULL
$$;
--> statement-breakpoint
CREATE FUNCTION public.staff_list()
RETURNS TABLE (id uuid, full_name text, email text, role public.staff_role, status text, last_sign_in_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id, p.full_name, p.email, p.role,
         CASE
           WHEN p.deleted_at IS NOT NULL THEN 'removed'
           WHEN u.last_sign_in_at IS NOT NULL THEN 'active'
           WHEN u.invited_at IS NOT NULL THEN 'invited'
           ELSE 'no_access'
         END,
         u.last_sign_in_at
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
   WHERE app.staff_role() = 'admin'
     AND p.tenant_id = app.tenant_id()
     AND p.role IS NOT NULL
$$;
--> statement-breakpoint
-- Before an invite is sent: does any account (owner, member, staff of any tenant) use this email?
CREATE FUNCTION public.staff_email_in_use(p_email text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_email text := lower(trim(p_email));
BEGIN
  PERFORM app.require_staff_admin();
  RETURN EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = v_email)
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.email) = v_email);
END
$$;
--> statement-breakpoint
-- Attaches a staff profile only to an account the invite flow has just created: no profile, no
-- membership, never signed in, email not confirmed, the same email, created in the last ten
-- minutes. Never to an existing account (an owner, a member, staff of another tenant).
CREATE FUNCTION public.create_staff_profile(p_user_id uuid, p_full_name text, p_email text, p_role public.staff_role)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := app.require_staff_admin();
  v_name text := trim(p_full_name);
  v_email text := lower(trim(p_email));
  account record;
BEGIN
  IF p_role IS NULL OR v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 200 OR v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'Name, email and role are required' USING ERRCODE = '22023';
  END IF;
  SELECT u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at INTO account
    FROM auth.users u WHERE u.id = p_user_id;
  IF NOT FOUND
     OR lower(account.email) IS DISTINCT FROM v_email
     OR account.last_sign_in_at IS NOT NULL
     OR account.email_confirmed_at IS NOT NULL
     OR account.created_at IS NULL
     OR account.created_at < now() - interval '10 minutes'
     OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.customer_member m WHERE m.profile_id = p_user_id) THEN
    RAISE EXCEPTION 'This account cannot get a staff profile' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.profiles (id, tenant_id, full_name, email, role)
  VALUES (p_user_id, v_tenant, v_name, v_email, p_role);
  RETURN p_user_id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.change_staff_role(p_id uuid, p_role public.staff_role) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := app.require_staff_admin();
  target public.profiles;
  open_orders integer;
BEGIN
  IF p_role IS NULL THEN
    RAISE EXCEPTION 'The role is required' USING ERRCODE = '22023';
  END IF;
  IF p_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot change your own role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles p
   WHERE p.id = p_id AND p.tenant_id = v_tenant AND p.role IS NOT NULL AND p.deleted_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff member not found' USING ERRCODE = 'P0002';
  END IF;
  IF target.role = p_role THEN
    RETURN;
  END IF;
  IF target.role = 'technician' THEN
    open_orders := app.technician_open_orders(p_id);
    IF open_orders > 0 THEN
      RAISE EXCEPTION 'The technician has open work orders' USING ERRCODE = '55000',
        DETAIL = jsonb_build_object('openOrders', open_orders)::text;
    END IF;
  END IF;
  UPDATE public.profiles SET role = p_role WHERE id = p_id;
END
$$;
--> statement-breakpoint
-- Soft delete; the server then bans the auth account so no session can be refreshed. Access ends
-- at once anyway, because the RLS helpers no longer find the profile.
CREATE FUNCTION public.remove_staff(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := app.require_staff_admin();
  target public.profiles;
  open_orders integer;
BEGIN
  IF p_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot remove yourself' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles p
   WHERE p.id = p_id AND p.tenant_id = v_tenant AND p.role IS NOT NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff member not found' USING ERRCODE = 'P0002';
  END IF;
  IF target.deleted_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF target.role = 'technician' THEN
    open_orders := app.technician_open_orders(p_id);
    IF open_orders > 0 THEN
      RAISE EXCEPTION 'The technician has open work orders' USING ERRCODE = '55000',
        DETAIL = jsonb_build_object('openOrders', open_orders)::text;
    END IF;
  END IF;
  UPDATE public.profiles SET deleted_at = now() WHERE id = p_id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.require_staff_admin(), app.technician_open_orders(uuid) FROM public;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_list(), public.staff_email_in_use(text),
  public.create_staff_profile(uuid, text, text, public.staff_role),
  public.change_staff_role(uuid, public.staff_role), public.remove_staff(uuid)
  FROM public, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_list(), public.staff_email_in_use(text),
  public.create_staff_profile(uuid, text, text, public.staff_role),
  public.change_staff_role(uuid, public.staff_role), public.remove_staff(uuid)
  TO authenticated;
