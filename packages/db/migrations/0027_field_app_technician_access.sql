ALTER TYPE "public"."audit_action" ADD VALUE 'read';--> statement-breakpoint
ALTER POLICY "property_access_select" ON "property_access" TO authenticated USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint

-- Field app, PR 1 (decided 2026-12-09).
-- 1. Technician access on: the field app has two-factor login, the condition set on 2026-12-07.
--    app.staff_role() still returns a role only at aal2, so every technician policy needs it.
CREATE OR REPLACE FUNCTION app.technician_access_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT true
$$;
--> statement-breakpoint
-- The access-details policy above no longer calls it (office only now).
DROP FUNCTION app.is_open_assignment_property(uuid);
--> statement-breakpoint

-- 2. Access details (key location, codes, neighbour) for the technician of an open order, only
--    on request, and every read audited (who, which order, when). Not part of the order detail.
--    The caller's order if it is assigned to them and open (scheduled or in progress), else NULL.
CREATE FUNCTION app.open_assigned_order(p_id uuid) RETURNS public.work_order
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT w.*
    FROM public.work_order w
   WHERE w.id = p_id
     AND w.tenant_id = app.tenant_id()
     AND app.technician_access_enabled()
     AND app.staff_role() = 'technician'
     AND w.technician_id = auth.uid()
     AND w.status IN ('scheduled', 'in_progress')
     AND w.deleted_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.open_assigned_order(uuid) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
-- The live access row of the order's property, if any field is filled in.
CREATE FUNCTION app.order_access_row(p_order public.work_order) RETURNS public.property_access
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.*
    FROM public.property_access a
   WHERE a.property_id = p_order.property_id
     AND a.tenant_id = p_order.tenant_id
     AND a.deleted_at IS NULL
     AND coalesce(a.key_location, a.door_code, a.alarm_code, a.neighbour_name, a.neighbour_phone, a.notes) IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.order_access_row(public.work_order) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION public.work_order_access(p_id uuid)
RETURNS TABLE (
  key_location text, door_code text, alarm_code text,
  neighbour_name text, neighbour_phone text, notes text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.open_assigned_order(p_id);
  a public.property_access;
BEGIN
  IF o.id IS NULL THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  a := app.order_access_row(o);
  IF a.id IS NULL THEN
    RAISE EXCEPTION 'No access details for this property' USING ERRCODE = 'P0002';
  END IF;
  PERFORM app.write_audit(o.tenant_id, 'property_access', a.id, 'read', NULL,
    jsonb_build_object('work_order_id', o.id, 'property_id', o.property_id));
  RETURN QUERY SELECT a.key_location, a.door_code, a.alarm_code, a.neighbour_name, a.neighbour_phone, a.notes;
END
$$;
--> statement-breakpoint
-- Whether the button makes sense: the same check, without reading or auditing anything.
CREATE FUNCTION public.work_order_has_access_details(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((app.order_access_row(app.open_assigned_order(p_id))).id IS NOT NULL, false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.work_order_access(uuid), public.work_order_has_access_details(uuid) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.work_order_access(uuid), public.work_order_has_access_details(uuid) TO authenticated;
