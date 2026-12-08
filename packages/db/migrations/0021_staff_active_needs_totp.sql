-- Staff access is complete only with a password and a verified TOTP factor (decision of
-- 2026-12-08). Opening an invite link already sets last_sign_in_at in Supabase, so it no longer
-- counts. The last-admin rule and the "active" status on the Korisnici page use the same test.

-- 1. Has this account finished setting up portal access? Password set, verified TOTP factor.
CREATE FUNCTION app.staff_access_ready(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM auth.users u
     WHERE u.id = p_user_id
       AND coalesce(u.encrypted_password, '') <> ''
       AND EXISTS (
         SELECT 1 FROM auth.mfa_factors f
          WHERE f.user_id = u.id
            AND f.factor_type::text = 'totp'
            AND f.status::text = 'verified'
       )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.staff_access_ready(uuid) FROM public;
--> statement-breakpoint

-- 2. The last-admin rule counts only admins whose access is set up and who are neither banned nor
--    removed.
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
         AND (u.banned_until IS NULL OR u.banned_until <= now())
         AND app.staff_access_ready(p.id)
    ) THEN
      RAISE EXCEPTION 'The last active admin of a tenant cannot be demoted or removed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint

-- 3. Status: "active" only with access set up; technicians stay "no_access" while technician access
--    is switched off; "invited" once the invite went out or the link was opened.
CREATE OR REPLACE FUNCTION public.staff_list()
RETURNS TABLE (id uuid, full_name text, email text, role public.staff_role, status text, last_sign_in_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id, p.full_name, p.email, p.role,
         CASE
           WHEN p.deleted_at IS NOT NULL THEN 'removed'
           WHEN p.role = 'technician' AND NOT app.technician_access_enabled() THEN 'no_access'
           WHEN app.staff_access_ready(p.id) THEN 'active'
           WHEN u.invited_at IS NOT NULL OR u.last_sign_in_at IS NOT NULL THEN 'invited'
           ELSE 'no_access'
         END,
         u.last_sign_in_at
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
   WHERE app.staff_role() = 'admin'
     AND p.tenant_id = app.tenant_id()
     AND p.role IS NOT NULL
$$;
