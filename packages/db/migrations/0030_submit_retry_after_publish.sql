-- A repeated submit by the order's own technician after the report was published at once
-- (AP-45 auto-publish: completed → reviewed) returns the order's state instead of "not found".
-- The field app resends a submit whose answer it lost; until now that retry looked like a
-- reassigned order (and the dev end-to-end run of 2026-12-14 showed it). The technician learns
-- only the state of their own order; every other report function still hides a published order
-- from them. Otherwise submit_work_order is as in 0029; its grants stay.
CREATE OR REPLACE FUNCTION public.submit_work_order(p_id uuid, p_time_spent_minutes integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order;
  missing jsonb;
  missing_photos jsonb;
  missing_meter_photos jsonb;
  answer record;
  finding_id uuid;
  auto_publish boolean;
BEGIN
  SELECT * INTO o FROM public.work_order w
   WHERE w.id = p_id AND w.tenant_id = app.tenant_id() AND w.deleted_at IS NULL
     AND w.status IN ('reviewed', 'invoiced')
     AND app.technician_access_enabled() AND app.staff_role() = 'technician'
     AND w.technician_id = auth.uid();
  IF FOUND THEN
    RETURN o.status::text;
  END IF;
  o := app.report_order(p_id);
  IF o.status IN ('completed', 'reviewed', 'invoiced') THEN
    RETURN o.status::text;
  END IF;
  IF o.status <> 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  IF p_time_spent_minutes IS NULL OR p_time_spent_minutes NOT BETWEEN 0 AND 1440 THEN
    RAISE EXCEPTION 'The time spent is not valid' USING ERRCODE = '22023';
  END IF;

  UPDATE public.meter_reading r
     SET warning = app.meter_warning(r.meter_id, r.value, r.read_at, r.id)::public.meter_warning
   WHERE r.work_order_id = o.id;

  WITH items AS (
    SELECT (e ->> 'id')::uuid AS item_id, coalesce((e ->> 'perRoom')::boolean, false) AS per_room
      FROM jsonb_array_elements(o.checklist) e
  ), expected AS (
    SELECT i.item_id, NULL::uuid AS room_id FROM items i WHERE NOT i.per_room
    UNION ALL
    SELECT i.item_id, r.id FROM items i
      JOIN public.room r ON r.property_id = o.property_id AND r.deleted_at IS NULL
     WHERE i.per_room
  )
  SELECT jsonb_agg(jsonb_build_object('itemId', x.item_id, 'roomId', x.room_id)) INTO missing
    FROM expected x
   WHERE NOT EXISTS (
     SELECT 1 FROM public.checklist_answer a
      WHERE a.work_order_id = o.id AND a.item_id = x.item_id AND a.room_id IS NOT DISTINCT FROM x.room_id
   );
  SELECT jsonb_agg(jsonb_build_object('answerId', a.id, 'itemId', a.item_id, 'roomId', a.room_id)) INTO missing_photos
    FROM public.checklist_answer a
    JOIN jsonb_array_elements(o.checklist) e ON e ->> 'id' = a.item_id::text
   WHERE a.work_order_id = o.id AND a.result <> 'not_possible'
     AND coalesce((e ->> 'photoRequired')::boolean, false)
     AND NOT EXISTS (SELECT 1 FROM public.photo p WHERE p.answer_id = a.id);
  -- FA-26: every reading needs its meter photo (a removed photo does not count).
  SELECT jsonb_agg(jsonb_build_object('readingId', r.id, 'meterId', r.meter_id) ORDER BY r.created_at, r.id)
    INTO missing_meter_photos
    FROM public.meter_reading r
   WHERE r.work_order_id = o.id AND r.deleted_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.photo p
        WHERE p.id = r.photo_id AND p.work_order_id = o.id AND p.deleted_at IS NULL
     );
  IF missing IS NOT NULL OR missing_photos IS NOT NULL OR missing_meter_photos IS NOT NULL THEN
    RAISE EXCEPTION 'The report is incomplete' USING ERRCODE = '23514',
      DETAIL = jsonb_build_object(
        'missingAnswers', coalesce(missing, '[]'),
        'missingPhotos', coalesce(missing_photos, '[]'),
        'missingMeterPhotos', coalesce(missing_meter_photos, '[]')
      )::text;
  END IF;

  FOR answer IN
    SELECT a.id, a.finding_work_order_id FROM public.checklist_answer a
     WHERE a.work_order_id = o.id AND a.finding_work_order_id IS NOT NULL
       AND NOT (a.result = 'issue' AND NOT a.resolved_on_site)
  LOOP
    UPDATE public.work_order SET status = 'cancelled', cancel_reason = 'Nalaz ispravljen u izvještaju'
     WHERE id = answer.finding_work_order_id AND status = 'draft';
    IF FOUND THEN
      UPDATE public.checklist_answer SET finding_work_order_id = NULL WHERE id = answer.id;
    END IF;
  END LOOP;

  FOR answer IN
    SELECT a.id, a.note, a.urgency, r.name AS room_name, e ->> 'text' AS item_text
      FROM public.checklist_answer a
      JOIN jsonb_array_elements(o.checklist) e ON e ->> 'id' = a.item_id::text
      LEFT JOIN public.room r ON r.id = a.room_id
     WHERE a.work_order_id = o.id AND a.result = 'issue' AND NOT a.resolved_on_site
       AND a.finding_work_order_id IS NULL
     ORDER BY a.created_at, a.id
  LOOP
    INSERT INTO public.work_order (tenant_id, property_id, type, status, priority, origin, description, parent_id)
    VALUES (o.tenant_id, o.property_id, 'intervention', 'draft', answer.urgency::text::public.work_order_priority,
            'finding', left(answer.item_text || coalesce(' (' || answer.room_name || ')', '') || ': ' || answer.note, 2000), o.id)
    RETURNING id INTO finding_id;
    UPDATE public.checklist_answer SET finding_work_order_id = finding_id WHERE id = answer.id;
  END LOOP;

  UPDATE public.work_order
     SET status = 'completed', finished_at = now(), time_spent_minutes = p_time_spent_minutes
   WHERE id = o.id;

  SELECT coalesce((t.settings ->> 'autoPublishCleanReports')::boolean, false) INTO auto_publish
    FROM public.tenant t WHERE t.id = o.tenant_id;
  IF auto_publish
     AND NOT EXISTS (SELECT 1 FROM public.checklist_answer a WHERE a.work_order_id = o.id AND a.result <> 'ok')
     AND NOT EXISTS (SELECT 1 FROM public.meter_reading r WHERE r.work_order_id = o.id AND r.warning IS NOT NULL) THEN
    UPDATE public.work_order SET status = 'reviewed', published_at = now(), published_by = NULL WHERE id = o.id;
    RETURN 'reviewed';
  END IF;
  RETURN 'completed';
END
$$;
