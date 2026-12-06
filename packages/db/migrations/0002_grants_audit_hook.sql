-- Privileges, integrity triggers, the audit trail (rule 7) and the access token hook.

-- 1. Privileges. Supabase grants everything on public tables to anon and authenticated
--    by default; start from nothing and grant only what the policies are written for.
REVOKE ALL ON TABLE public.tenant, public.profiles, public.customer, public.customer_member, public.audit_log FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON TABLE public.tenant TO authenticated;
--> statement-breakpoint
GRANT SELECT ON TABLE public.profiles TO authenticated;
--> statement-breakpoint
-- Users edit their own name, phone and language; role changes are limited to admins by a trigger.
GRANT UPDATE (full_name, phone, language, role, updated_at) ON TABLE public.profiles TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.customer, public.customer_member TO authenticated;
--> statement-breakpoint
GRANT SELECT ON TABLE public.audit_log TO authenticated;
--> statement-breakpoint
-- The service role bypasses RLS; it may read the audit log but never write to it directly.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.audit_log FROM service_role;
--> statement-breakpoint

-- 2. updated_at is maintained by the database.
CREATE FUNCTION app.set_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tenant FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.customer FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.customer_member FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint

-- 3. id and tenant_id never change, for any role (rows cannot move between tenants).
CREATE FUNCTION app.prevent_key_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'id and tenant_id of % cannot be changed', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.tenant FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.customer FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.customer_member FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint

-- 4. Only an admin may change a staff role (users may update their own profile otherwise).
CREATE FUNCTION app.guard_profile_role() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND current_user = 'authenticated'
     AND app.staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an admin can change a role' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_profile_role BEFORE UPDATE OF role ON public.profiles FOR EACH ROW EXECUTE FUNCTION app.guard_profile_role();
--> statement-breakpoint

-- 5. Audit trail. Rows are written only by these SECURITY DEFINER trigger functions.
--    The actor is the logged-in user, or app.actor_id set by trusted server code.
CREATE FUNCTION app.write_audit(
  p_tenant_id uuid, p_object_type text, p_object_id uuid,
  p_action public.audit_action, p_old jsonb, p_new jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.audit_log (tenant_id, actor_id, object_type, object_id, action, old_values, new_values)
  VALUES (
    p_tenant_id,
    coalesce(auth.uid(), nullif(current_setting('app.actor_id', true), '')::uuid),
    p_object_type, p_object_id, p_action, p_old, p_new
  );
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.write_audit(uuid, text, uuid, public.audit_action, jsonb, jsonb) FROM public;
--> statement-breakpoint
CREATE FUNCTION app.audit_profile_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role IS NOT NULL THEN
      PERFORM app.write_audit(NEW.tenant_id, 'profiles', NEW.id, 'insert', NULL, jsonb_build_object('role', NEW.role));
    END IF;
  ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM app.write_audit(NEW.tenant_id, 'profiles', NEW.id, 'update',
      jsonb_build_object('role', OLD.role), jsonb_build_object('role', NEW.role));
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_profile_role AFTER INSERT OR UPDATE OF role ON public.profiles FOR EACH ROW EXECUTE FUNCTION app.audit_profile_role();
--> statement-breakpoint
CREATE FUNCTION app.audit_customer_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.write_audit(NEW.tenant_id, 'customer_member', NEW.id, 'insert', NULL, to_jsonb(NEW));
  ELSIF TG_OP = 'UPDATE' THEN
    PERFORM app.write_audit(NEW.tenant_id, 'customer_member', NEW.id, 'update', to_jsonb(OLD), to_jsonb(NEW));
  ELSE
    PERFORM app.write_audit(OLD.tenant_id, 'customer_member', OLD.id, 'delete', to_jsonb(OLD), NULL);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_customer_member AFTER INSERT OR UPDATE OR DELETE ON public.customer_member FOR EACH ROW EXECUTE FUNCTION app.audit_customer_member();
--> statement-breakpoint
-- Audit rows are never changed or deleted, also not by roles that bypass RLS.
CREATE FUNCTION app.audit_log_is_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: rows cannot be changed or deleted' USING ERRCODE = '42501';
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON public.audit_log FOR EACH ROW EXECUTE FUNCTION app.audit_log_is_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON public.audit_log FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_is_append_only();
--> statement-breakpoint

-- 6. Custom access token hook: adds tenant_id and, for staff, staff_role to the JWT.
--    Enable it in Supabase: Authentication > Hooks > Custom Access Token > public.custom_access_token_hook.
CREATE FUNCTION public.custom_access_token_hook(event jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  claims jsonb := coalesce(event -> 'claims', '{}'::jsonb) - 'tenant_id' - 'staff_role';
  profile record;
BEGIN
  SELECT p.tenant_id, p.role INTO profile
  FROM public.profiles p
  WHERE p.id = (event ->> 'user_id')::uuid AND p.deleted_at IS NULL;

  IF FOUND THEN
    claims := claims || jsonb_build_object('tenant_id', profile.tenant_id);
    IF profile.role IS NOT NULL THEN
      claims := claims || jsonb_build_object('staff_role', profile.role);
    END IF;
  END IF;

  RETURN jsonb_set(event, '{claims}', claims);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM public, anon, authenticated;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;
--> statement-breakpoint
GRANT SELECT ON TABLE public.profiles TO supabase_auth_admin;
--> statement-breakpoint
CREATE POLICY profiles_select_for_token_hook ON public.profiles AS PERMISSIVE FOR SELECT TO supabase_auth_admin USING (true);
