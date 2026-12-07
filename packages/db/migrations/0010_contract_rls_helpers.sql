-- RLS and trigger helpers for contracts; the policies and triggers in 0011 call these.
SET check_function_bodies = off;
--> statement-breakpoint
-- An owner (not a family member) of the customer, while membership and customer are active.
-- Family members do not see contracts (docs/fsd.md §3).
CREATE FUNCTION app.is_customer_owner(p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.customer_member m
    JOIN public.customer c ON c.id = m.customer_id AND c.tenant_id = m.tenant_id
    WHERE m.customer_id = p_customer_id
      AND m.profile_id = auth.uid()
      AND m.role = 'owner'
      AND m.tenant_id = app.tenant_id()
      AND m.deleted_at IS NULL
      AND c.deleted_at IS NULL
  )
$$;
--> statement-breakpoint
-- The end date is a contract's last day: it counts as ended from the next day (in the
-- properties' time zone), or once marked ended. Used until a daily job updates the status.
CREATE FUNCTION app.contract_effective_status(p_status text, p_end_date date) RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_status = 'draft' THEN 'draft'
    WHEN p_status = 'ended' THEN 'ended'
    WHEN p_end_date IS NOT NULL AND p_end_date < (now() AT TIME ZONE 'Europe/Sarajevo')::date THEN 'ended'
    ELSE 'active'
  END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_customer_owner(uuid), app.contract_effective_status(text, date) FROM public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.is_customer_owner(uuid) TO authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.contract_effective_status(text, date) TO authenticated, service_role;
--> statement-breakpoint
RESET check_function_bodies;