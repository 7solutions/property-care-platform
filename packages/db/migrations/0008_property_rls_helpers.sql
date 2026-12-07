-- RLS helpers for properties and the initial inspection; policies in 0009 call these.
-- They read tables created in 0009, so body checks are off here (as in 0000).
SET check_function_bodies = off;
--> statement-breakpoint
-- An owner or member of the property's customer, while property and customer are not deleted.
CREATE FUNCTION app.is_property_member(p_property_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.property p
    WHERE p.id = p_property_id
      AND p.tenant_id = app.tenant_id()
      AND p.deleted_at IS NULL
      AND app.is_customer_member(p.customer_id)
  )
$$;
--> statement-breakpoint
-- Owners and members see an inspection, its rooms, photos and addenda only once it is completed.
CREATE FUNCTION app.is_completed_inspection_member(p_inspection_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.inspection i
    WHERE i.id = p_inspection_id
      AND i.status = 'completed'
      AND i.deleted_at IS NULL
      AND app.is_property_member(i.property_id)
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_property_member(uuid), app.is_completed_inspection_member(uuid) FROM public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.is_property_member(uuid), app.is_completed_inspection_member(uuid) TO authenticated;
--> statement-breakpoint
RESET check_function_bodies;
