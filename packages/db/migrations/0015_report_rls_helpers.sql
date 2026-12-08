-- RLS and report helpers for visit reports; the policies and functions of 0016 call these
-- (decided 2026-12-07). They read tables created in 0016, so body checks are off here.
SET check_function_bodies = off;
--> statement-breakpoint
-- A work order assigned to the calling technician (scheduled, in progress or completed): its
-- answers, readings and photos. Requires the technician switch of 0013, which is off until
-- the field app has two-factor login.
CREATE FUNCTION app.is_assigned_work_order(p_work_order_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT app.technician_access_enabled()
     AND app.staff_role() = 'technician'
     AND EXISTS (
       SELECT 1
       FROM public.work_order w
       WHERE w.id = p_work_order_id
         AND w.technician_id = auth.uid()
         AND w.tenant_id = app.tenant_id()
         AND w.status IN ('scheduled', 'in_progress', 'completed')
         AND w.deleted_at IS NULL
     )
$$;
--> statement-breakpoint
-- FA-26, per meter: 'decreased' when the value is below the previous reading; 'unusual' when
-- the daily use since the previous reading is more than three times the daily use between the
-- two readings before it (or any use after a period without use). Null otherwise, and when
-- there is not enough history. p_exclude is the reading itself.
CREATE FUNCTION app.meter_warning(p_meter_id uuid, p_value numeric, p_read_at timestamptz, p_exclude uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  prev record;
  prev2 record;
  days_now numeric;
  days_prev numeric;
  rate_now numeric;
  rate_prev numeric;
BEGIN
  SELECT r.value, r.read_at INTO prev
    FROM public.meter_reading r
   WHERE r.meter_id = p_meter_id AND r.read_at < p_read_at AND r.deleted_at IS NULL
     AND r.id IS DISTINCT FROM p_exclude
   ORDER BY r.read_at DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF p_value < prev.value THEN
    RETURN 'decreased';
  END IF;

  SELECT r.value, r.read_at INTO prev2
    FROM public.meter_reading r
   WHERE r.meter_id = p_meter_id AND r.read_at < prev.read_at AND r.deleted_at IS NULL
     AND r.id IS DISTINCT FROM p_exclude
   ORDER BY r.read_at DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  days_now := extract(epoch FROM p_read_at - prev.read_at) / 86400;
  days_prev := extract(epoch FROM prev.read_at - prev2.read_at) / 86400;
  rate_now := (p_value - prev.value) / days_now;
  rate_prev := (prev.value - prev2.value) / days_prev;
  IF (rate_prev = 0 AND rate_now > 0) OR (rate_prev > 0 AND rate_now > 3 * rate_prev) THEN
    RETURN 'unusual';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_assigned_work_order(uuid), app.meter_warning(uuid, numeric, timestamptz, uuid) FROM public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.is_assigned_work_order(uuid), app.meter_warning(uuid, numeric, timestamptz, uuid) TO authenticated;
--> statement-breakpoint
RESET check_function_bodies;
