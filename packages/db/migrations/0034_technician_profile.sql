CREATE TABLE "password_change_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"succeeded" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "password_change_attempt" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_idempotency" DROP CONSTRAINT "api_idempotency_method";--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "app_language" "language";--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "push_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "password_change_attempt" ADD CONSTRAINT "password_change_attempt_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_change_attempt" ADD CONSTRAINT "password_change_attempt_user_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "password_change_attempt_user_created_idx" ON "password_change_attempt" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "api_idempotency" ADD CONSTRAINT "api_idempotency_method" CHECK ("api_idempotency"."method" in ('POST', 'PUT', 'PATCH', 'DELETE'));--> statement-breakpoint


-- Technician profile (field app, decided 2026-12-17): the user edits their own name, phone,
-- app language and notifications through public.update_my_profile only (validated, name and
-- phone audited). Role, tenant, e-mail, removal and assignments stay with the office: the
-- direct column grants are taken back, the role and key guards of 0002/0019 stay.

-- 1. Grants. No user writes profiles directly any more; the attempts table is written only by
--    the service role's functions below (the service role may read it, as every table).
REVOKE UPDATE (full_name, phone, language, updated_at) ON TABLE public.profiles FROM authenticated;
--> statement-breakpoint
REVOKE ALL ON TABLE public.password_change_attempt FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.password_change_attempt TO service_role;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.password_change_attempt FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint

-- 2. Audit of name and phone changes, whoever makes them (rule 7 covers roles and removals in
--    audit_profile_role; contact details are audited so the office sees who changed them).
CREATE FUNCTION app.audit_profile_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  old_values jsonb := '{}'::jsonb;
  new_values jsonb := '{}'::jsonb;
BEGIN
  IF NEW.full_name IS DISTINCT FROM OLD.full_name THEN
    old_values := old_values || jsonb_build_object('full_name', OLD.full_name);
    new_values := new_values || jsonb_build_object('full_name', NEW.full_name);
  END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN
    old_values := old_values || jsonb_build_object('phone', OLD.phone);
    new_values := new_values || jsonb_build_object('phone', NEW.phone);
  END IF;
  IF new_values <> '{}'::jsonb THEN
    PERFORM app.write_audit(NEW.tenant_id, 'profiles', NEW.id, 'update', old_values, new_values);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_profile_contact() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER audit_profile_contact AFTER UPDATE OF full_name, phone ON public.profiles
FOR EACH ROW EXECUTE FUNCTION app.audit_profile_contact();
--> statement-breakpoint

-- 3. The user's own profile. Only the keys present change. Staff need two-factor login
--    (app.staff_role() is null at aal1); owners and members may rename themselves as before.
--    The phone follows the office phone's rule (migration 0032).
CREATE FUNCTION public.update_my_profile(p_changes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  me uuid := auth.uid();
  my_tenant uuid := app.tenant_id();
  unknown_key text;
  current public.profiles;
  v_name text;
  v_phone text;
  v_language public.language;
  v_push boolean;
BEGIN
  IF me IS NULL OR my_tenant IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' OR p_changes = '{}'::jsonb THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;
  SELECT k INTO unknown_key FROM jsonb_object_keys(p_changes) k
   WHERE k NOT IN ('full_name', 'phone', 'app_language', 'push_enabled') LIMIT 1;
  IF unknown_key IS NOT NULL THEN
    RAISE EXCEPTION 'This field cannot be changed: %', unknown_key USING ERRCODE = '22023';
  END IF;
  SELECT * INTO current FROM public.profiles p
   WHERE p.id = me AND p.tenant_id = my_tenant AND p.deleted_at IS NULL
     FOR UPDATE;
  IF NOT FOUND OR (current.role IS NOT NULL AND app.staff_role() IS NULL) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  v_name := current.full_name;
  v_phone := current.phone;
  v_language := current.app_language;
  v_push := current.push_enabled;

  IF p_changes ? 'full_name' THEN
    IF jsonb_typeof(p_changes -> 'full_name') <> 'string'
       OR length(btrim(p_changes ->> 'full_name')) NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'The name is not valid' USING ERRCODE = '22023';
    END IF;
    v_name := btrim(p_changes ->> 'full_name');
  END IF;
  IF p_changes ? 'phone' THEN
    IF jsonb_typeof(p_changes -> 'phone') = 'null' THEN
      v_phone := NULL;
    ELSIF jsonb_typeof(p_changes -> 'phone') = 'string' THEN
      v_phone := nullif(btrim(p_changes ->> 'phone'), '');
      IF v_phone IS NOT NULL AND (
           v_phone !~ '^\+?[0-9(][0-9 ()/-]*[0-9]$'
           OR length(regexp_replace(v_phone, '[^0-9]', '', 'g')) NOT BETWEEN 6 AND 15
           OR length(v_phone) > 30) THEN
        RAISE EXCEPTION 'The phone number is not valid' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'The phone number is not valid' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_changes ? 'app_language' THEN
    IF jsonb_typeof(p_changes -> 'app_language') = 'null' THEN
      v_language := NULL;
    ELSIF p_changes ->> 'app_language' IN ('bs', 'de', 'en') THEN
      v_language := (p_changes ->> 'app_language')::public.language;
    ELSE
      RAISE EXCEPTION 'The language is not valid' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_changes ? 'push_enabled' THEN
    IF jsonb_typeof(p_changes -> 'push_enabled') <> 'boolean' THEN
      RAISE EXCEPTION 'The notification setting is not valid' USING ERRCODE = '22023';
    END IF;
    v_push := (p_changes ->> 'push_enabled')::boolean;
  END IF;

  UPDATE public.profiles p
     SET full_name = v_name, phone = v_phone, app_language = v_language, push_enabled = v_push
   WHERE p.id = me;
  RETURN jsonb_build_object('full_name', v_name, 'phone', v_phone,
    'app_language', v_language, 'push_enabled', v_push);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.update_my_profile(jsonb) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.update_my_profile(jsonb) TO authenticated;
--> statement-breakpoint

-- 4. Password changes (POST /api/v1/me/password): the API checks the current password with
--    Supabase Auth and sets the new one through the admin API, as the service role. These two
--    keep the attempts: at most 5 failed ones in 15 minutes; a change is audited. Old attempts
--    of the user (a day) are deleted on the way.
CREATE FUNCTION public.password_change_allowed(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (SELECT count(*) FROM public.password_change_attempt a
           WHERE a.user_id = p_user AND NOT a.succeeded
             AND a.created_at > now() - interval '15 minutes') < 5
$$;
--> statement-breakpoint
CREATE FUNCTION public.record_password_change(p_user uuid, p_succeeded boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  user_tenant uuid;
BEGIN
  SELECT p.tenant_id INTO user_tenant FROM public.profiles p
   WHERE p.id = p_user AND p.deleted_at IS NULL;
  IF user_tenant IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.password_change_attempt a
   WHERE a.user_id = p_user AND a.created_at < now() - interval '1 day';
  INSERT INTO public.password_change_attempt (tenant_id, user_id, succeeded)
  VALUES (user_tenant, p_user, coalesce(p_succeeded, false));
  IF p_succeeded THEN
    PERFORM set_config('app.actor_id', p_user::text, true);
    PERFORM app.write_audit(user_tenant, 'profiles', p_user, 'update', NULL,
      jsonb_build_object('password_changed', true));
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.password_change_allowed(uuid), public.record_password_change(uuid, boolean)
  FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.password_change_allowed(uuid), public.record_password_change(uuid, boolean)
  TO service_role;
