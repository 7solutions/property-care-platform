-- "Password set" on Supabase (decision of 2026-12-08). Supabase's createUser without a password
-- stores a random hash in auth.users.encrypted_password, so a non-empty hash does not mean the
-- person chose a password (checked on the development project). The invite flow now records a
-- fingerprint of that initial hash when it attaches the profile; a password counts as set once the
-- account's hash differs from it, whichever way it was set (set-password page, recovery link).
-- Accounts not created by the invite flow (seeded with a real password) have no fingerprint and
-- count as having a password.

-- 1. The fingerprint, in the private app schema: no API, no logged-in user can read it.
CREATE TABLE app.staff_initial_password (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant (id),
  profile_id uuid NOT NULL UNIQUE REFERENCES public.profiles (id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
--> statement-breakpoint
ALTER TABLE app.staff_initial_password ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE app.staff_initial_password FROM public, anon, authenticated, service_role;
--> statement-breakpoint

-- 2. Has the person chosen a password? A hash, and not the one the invite flow started with.
CREATE FUNCTION app.password_set(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM auth.users u
     WHERE u.id = p_user_id
       AND coalesce(u.encrypted_password, '') <> ''
       AND NOT EXISTS (
         SELECT 1 FROM app.staff_initial_password f
          WHERE f.profile_id = u.id
            AND f.fingerprint = md5(u.encrypted_password)
       )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.password_set(uuid) FROM public;
--> statement-breakpoint

-- 3. Access set up: password chosen and a verified TOTP factor.
CREATE OR REPLACE FUNCTION app.staff_access_ready(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT app.password_set(p_user_id)
     AND EXISTS (
       SELECT 1 FROM auth.mfa_factors f
        WHERE f.user_id = p_user_id
          AND f.factor_type::text = 'totp'
          AND f.status::text = 'verified'
     )
$$;
--> statement-breakpoint

-- 4. Needs a password link: signed in (the invite link was opened), no password chosen, not banned.
CREATE OR REPLACE FUNCTION app.needs_password(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM auth.users u
     WHERE u.id = p_user_id
       AND u.last_sign_in_at IS NOT NULL
       AND (u.banned_until IS NULL OR u.banned_until <= now())
  ) AND NOT app.password_set(p_user_id)
$$;
--> statement-breakpoint

-- 5. The invite flow records the fingerprint of the fresh account's initial hash (otherwise as in
--    migration 0019).
CREATE OR REPLACE FUNCTION public.create_staff_profile(p_user_id uuid, p_full_name text, p_email text, p_role public.staff_role)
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
  SELECT u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at, u.encrypted_password INTO account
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
  INSERT INTO app.staff_initial_password (tenant_id, profile_id, fingerprint)
  VALUES (v_tenant, p_user_id, md5(coalesce(account.encrypted_password, '')));
  RETURN p_user_id;
END
$$;
