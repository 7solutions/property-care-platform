-- Row-level security helpers (CLAUDE.md, rule 3). Policies in 0001 call these.
-- The access token carries only tenant_id and staff_role (see the hook in 0002);
-- owner/member access is checked through customer_member, never from claims.
-- is_customer_member reads a table created in 0001, so body checks are off here.
SET check_function_bodies = off;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
REVOKE ALL ON SCHEMA app FROM public;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO authenticated;
--> statement-breakpoint
CREATE FUNCTION app.tenant_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT nullif(auth.jwt() ->> 'tenant_id', '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app.staff_role() RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT nullif(auth.jwt() ->> 'staff_role', '') $$;
--> statement-breakpoint
-- SECURITY DEFINER so customer_member policies can call it without recursing into themselves.
CREATE FUNCTION app.is_customer_member(p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.customer_member m
    WHERE m.customer_id = p_customer_id
      AND m.profile_id = auth.uid()
      AND m.tenant_id = app.tenant_id()
      AND m.deleted_at IS NULL
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.tenant_id(), app.staff_role(), app.is_customer_member(uuid) FROM public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.tenant_id(), app.staff_role(), app.is_customer_member(uuid) TO authenticated;
--> statement-breakpoint
RESET check_function_bodies;
