-- RLS helpers for work orders; the policies of 0014 call these (decided 2026-12-07).
SET check_function_bodies = off;
--> statement-breakpoint
-- The switch for technician access. Off until the field app has two-factor login: technician
-- policies are written and tested, but every one of them requires this to return true.
-- Turning it on is a one-line migration that replaces this function to return true; the aal2
-- rule of app.staff_role() still applies on top.
CREATE FUNCTION app.technician_access_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT false
$$;
--> statement-breakpoint
-- A property of a work order assigned to the calling technician: scheduled, in progress or
-- completed (a draft or cancelled order shows nothing).
CREATE FUNCTION app.is_assigned_property(p_property_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT app.technician_access_enabled()
     AND app.staff_role() = 'technician'
     AND EXISTS (
       SELECT 1
       FROM public.work_order w
       WHERE w.property_id = p_property_id
         AND w.technician_id = auth.uid()
         AND w.tenant_id = app.tenant_id()
         AND w.status IN ('scheduled', 'in_progress', 'completed')
         AND w.deleted_at IS NULL
     )
$$;
--> statement-breakpoint
-- As above, but only while the order is open (scheduled or in progress): key, codes and
-- neighbour are shown only then (§12).
CREATE FUNCTION app.is_open_assignment_property(p_property_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT app.technician_access_enabled()
     AND app.staff_role() = 'technician'
     AND EXISTS (
       SELECT 1
       FROM public.work_order w
       WHERE w.property_id = p_property_id
         AND w.technician_id = auth.uid()
         AND w.tenant_id = app.tenant_id()
         AND w.status IN ('scheduled', 'in_progress')
         AND w.deleted_at IS NULL
     )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.technician_access_enabled(), app.is_assigned_property(uuid), app.is_open_assignment_property(uuid) FROM public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.technician_access_enabled(), app.is_assigned_property(uuid), app.is_open_assignment_property(uuid) TO authenticated;
--> statement-breakpoint
RESET check_function_bodies;
