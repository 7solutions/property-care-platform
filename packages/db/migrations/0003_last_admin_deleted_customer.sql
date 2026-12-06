-- 1. A tenant always keeps at least one active admin: the last one cannot be demoted,
--    soft-deleted or deleted (also not via auth.users cascade, and not by the service role).
CREATE FUNCTION app.keep_last_admin() RETURNS trigger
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
      SELECT 1 FROM public.profiles p
      WHERE p.tenant_id = OLD.tenant_id
        AND p.id <> OLD.id
        AND p.role = 'admin'
        AND p.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'The last active admin of a tenant cannot be demoted or removed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.keep_last_admin() FROM public;
--> statement-breakpoint
CREATE TRIGGER keep_last_admin BEFORE UPDATE OF role, deleted_at OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION app.keep_last_admin();
--> statement-breakpoint

-- 2. Owners and members lose access to a soft-deleted customer (and its memberships),
--    even with an active membership. Office staff still see it through their own policy branch.
CREATE OR REPLACE FUNCTION app.is_customer_member(p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.customer_member m
    JOIN public.customer c ON c.id = m.customer_id AND c.tenant_id = m.tenant_id
    WHERE m.customer_id = p_customer_id
      AND m.profile_id = auth.uid()
      AND m.tenant_id = app.tenant_id()
      AND m.deleted_at IS NULL
      AND c.deleted_at IS NULL
  )
$$;
--> statement-breakpoint

-- 3. The service role (server-side admin code) writes to tables whose triggers live in the
--    app schema; without USAGE every such write failed with "permission denied for schema app".
GRANT USAGE ON SCHEMA app TO service_role;
--> statement-breakpoint
-- Claim helpers are called from trigger conditions (e.g. guard_profile_role); they only read the JWT.
GRANT EXECUTE ON FUNCTION app.tenant_id(), app.staff_role() TO service_role;
