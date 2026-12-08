-- Correction to 0016, found by the end-to-end run on dev (2026-12-08): saving the same reading
-- again without readAt kept moving read_at to now(), so a retried call returned a different
-- response. read_at now stays when the value and photo are unchanged and no readAt is sent; a new
-- value without readAt still takes now(), and an explicit readAt is always used.
CREATE OR REPLACE FUNCTION public.save_meter_readings(p_id uuid, p_readings jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  o record;
  saved integer;
BEGIN
  SELECT w.id, w.tenant_id, w.property_id, w.status INTO o
    FROM public.work_order w WHERE w.id = p_id AND w.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  IF o.status <> 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.meter_reading (id, tenant_id, property_id, work_order_id, meter_id, value, photo_id, read_at)
  SELECT (e ->> 'id')::uuid, o.tenant_id, o.property_id, o.id, (e ->> 'meterId')::uuid, (e ->> 'value')::numeric,
         nullif(e ->> 'photoId', '')::uuid, coalesce(nullif(e ->> 'readAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_readings) e
  ON CONFLICT (id) DO UPDATE
    SET value = EXCLUDED.value, photo_id = EXCLUDED.photo_id,
        read_at = CASE
          WHEN (public.meter_reading.value, public.meter_reading.photo_id)
                 IS NOT DISTINCT FROM (EXCLUDED.value, EXCLUDED.photo_id)
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_readings) x
                            WHERE (x ->> 'id')::uuid = EXCLUDED.id AND nullif(x ->> 'readAt', '') IS NOT NULL)
          THEN public.meter_reading.read_at
          ELSE EXCLUDED.read_at
        END
    WHERE public.meter_reading.work_order_id = EXCLUDED.work_order_id
      AND public.meter_reading.meter_id = EXCLUDED.meter_id;
  GET DIAGNOSTICS saved = ROW_COUNT;
  IF saved < jsonb_array_length(p_readings) THEN
    RAISE EXCEPTION 'A reading id belongs to another reading' USING ERRCODE = '23505';
  END IF;
  RETURN saved;
END
$$;

