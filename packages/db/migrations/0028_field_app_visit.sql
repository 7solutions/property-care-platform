ALTER TABLE "photo" ADD COLUMN "latitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "photo" ADD COLUMN "longitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_position" CHECK (("photo"."latitude" is null) = ("photo"."longitude" is null) and ("photo"."latitude" is null or ("photo"."latitude" between -90 and 90 and "photo"."longitude" between -180 and 180)));--> statement-breakpoint
-- Field app PR 2, visit execution (decided 2026-12-13).
--
-- 1. FA-26: app.meter_warning compared rates after dividing, and numeric division rounded:
--    3 · (10/30) became 0.999…, so exactly three times the previous daily use counted as
--    "unusual". "More than three times" is now decided without dividing (both time spans are
--    positive). The app applies the same rule (@pcp/shared meterWarning; parity test).
CREATE OR REPLACE FUNCTION app.meter_warning(p_meter_id uuid, p_value numeric, p_read_at timestamptz, p_exclude uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  prev record;
  prev2 record;
  use_now numeric;
  use_prev numeric;
  span_now numeric;
  span_prev numeric;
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

  use_now := p_value - prev.value;
  use_prev := prev.value - prev2.value;
  span_now := extract(epoch FROM p_read_at - prev.read_at);
  span_prev := extract(epoch FROM prev.read_at - prev2.read_at);
  -- use_now / span_now > 3 · use_prev / span_prev, multiplied out.
  IF (use_prev = 0 AND use_now > 0) OR (use_prev > 0 AND use_now * span_prev > 3 * use_prev * span_now) THEN
    RETURN 'unusual';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- 2. The answer a photo documents, found by item and room (the app makes its ids on the phone
--    and never knows the server's answer id). As the caller (RLS): the order must be visible,
--    the item on the order's checklist copy, the room a live room of the order's property
--    (exactly when the item is checked per room), and the answer saved already.
CREATE FUNCTION public.work_order_photo_answer(p_id uuid, p_item_id uuid, p_room_id uuid)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  o record;
  item jsonb;
  found_answer uuid;
BEGIN
  SELECT w.id, w.property_id, w.checklist INTO o
    FROM public.work_order w WHERE w.id = p_id AND w.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT e INTO item FROM jsonb_array_elements(o.checklist) e WHERE e ->> 'id' = p_item_id::text;
  IF item IS NULL THEN
    RAISE EXCEPTION 'The item is not on this work order''s checklist' USING ERRCODE = '23514';
  END IF;
  IF coalesce((item ->> 'perRoom')::boolean, false) THEN
    IF p_room_id IS NULL THEN
      RAISE EXCEPTION 'This checklist item is answered per room' USING ERRCODE = '23514';
    END IF;
  ELSIF p_room_id IS NOT NULL THEN
    RAISE EXCEPTION 'This checklist item is not answered per room' USING ERRCODE = '23514';
  END IF;
  IF p_room_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.room r
     WHERE r.id = p_room_id AND r.property_id = o.property_id AND r.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The room is not part of this property' USING ERRCODE = '23514';
  END IF;

  SELECT a.id INTO found_answer
    FROM public.checklist_answer a
   WHERE a.work_order_id = o.id AND a.item_id = p_item_id
     AND a.room_id IS NOT DISTINCT FROM p_room_id AND a.deleted_at IS NULL;
  IF found_answer IS NULL THEN
    RAISE EXCEPTION 'Answer the item before adding its photo' USING ERRCODE = '55000';
  END IF;
  RETURN found_answer;
END
$$;
--> statement-breakpoint
-- 3. FA-26 in the app: the last two readings of each active meter of the order's property,
--    newest first, so the phone can warn at once. Readings of earlier visits are not visible
--    to the technician through RLS (only their own orders'), hence a checked function: only
--    the technician of the open order (app.open_assigned_order: aal2, scheduled or in
--    progress); the order's own readings, removed readings and rows of another tenant are left
--    out. Office staff read meter_reading directly and get nothing here.
CREATE FUNCTION public.work_order_meter_history(p_id uuid)
RETURNS TABLE (meter_id uuid, value numeric, read_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH o AS (
    SELECT w.id, w.tenant_id, w.property_id FROM app.open_assigned_order(p_id) w WHERE w.id IS NOT NULL
  ), ranked AS (
    SELECT r.meter_id, r.value, r.read_at,
           row_number() OVER (PARTITION BY r.meter_id ORDER BY r.read_at DESC, r.id) AS n
      FROM o
      JOIN public.meter m
        ON m.property_id = o.property_id AND m.tenant_id = o.tenant_id
       AND m.active AND m.deleted_at IS NULL
      JOIN public.meter_reading r
        ON r.meter_id = m.id AND r.tenant_id = o.tenant_id AND r.property_id = o.property_id
       AND r.deleted_at IS NULL AND r.work_order_id <> o.id
  )
  SELECT ranked.meter_id, ranked.value, ranked.read_at
    FROM ranked
   WHERE ranked.n <= 2
   ORDER BY ranked.meter_id, ranked.read_at DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.work_order_photo_answer(uuid, uuid, uuid), public.work_order_meter_history(uuid) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.work_order_photo_answer(uuid, uuid, uuid), public.work_order_meter_history(uuid) TO authenticated;
