CREATE TABLE "api_idempotency" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"body_hash" text NOT NULL,
	"status" integer NOT NULL,
	"response" jsonb NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '30 days' NOT NULL,
	CONSTRAINT "api_idempotency_user_key_unique" UNIQUE("user_id","key"),
	CONSTRAINT "api_idempotency_key" CHECK (char_length("api_idempotency"."key") between 1 and 255),
	CONSTRAINT "api_idempotency_method" CHECK ("api_idempotency"."method" in ('POST', 'PUT', 'DELETE')),
	CONSTRAINT "api_idempotency_path" CHECK ("api_idempotency"."path" like '/api/v1/%' and char_length("api_idempotency"."path") <= 500),
	CONSTRAINT "api_idempotency_body_hash" CHECK ("api_idempotency"."body_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_idempotency_status" CHECK ("api_idempotency"."status" between 200 and 299)
);
--> statement-breakpoint
ALTER TABLE "api_idempotency" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_idempotency" ADD CONSTRAINT "api_idempotency_user_fk" FOREIGN KEY ("user_id","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_idempotency_expires_idx" ON "api_idempotency" USING btree ("expires_at");--> statement-breakpoint
CREATE POLICY "api_idempotency_select" ON "api_idempotency" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and user_id = (select auth.uid()));--> statement-breakpoint
ALTER POLICY "photo_delete" ON "photo" TO authenticated USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint

-- Field app PR 3a, offline sync on the server (decided 2026-12-15, docs/decisions.md).
-- 1. The Idempotency-Key store (rule 8, docs/fsd.md §9). The table is above; it is read and
--    written only through the two functions below, as the calling user (auth.uid()), so a key
--    of one user is never visible to another. Users may read their own rows; nobody writes them
--    directly. The service role may read and delete (expiry by the scheduled jobs module).
REVOKE ALL ON TABLE public.api_idempotency FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.api_idempotency TO authenticated;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE public.api_idempotency TO service_role;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.api_idempotency FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
-- Staff at aal2 with a tenant (app.staff_role() is NULL otherwise): the users of the write API.
CREATE FUNCTION app.require_idempotency_user() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR app.tenant_id() IS NULL OR app.staff_role() IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
END
$$;
--> statement-breakpoint
-- The caller's stored answer for the key, unless it expired (30 days).
CREATE FUNCTION public.idempotent_response(p_key text)
RETURNS TABLE (method text, path text, body_hash text, status integer, response jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app.require_idempotency_user();
  RETURN QUERY
    SELECT i.method, i.path, i.body_hash, i.status, i.response
      FROM public.api_idempotency i
     WHERE i.user_id = auth.uid() AND i.tenant_id = app.tenant_id() AND i.key = p_key
       AND i.expires_at > now() AND i.deleted_at IS NULL;
END
$$;
--> statement-breakpoint
-- Stores a successful answer for the caller's key and returns what is stored: the first answer
-- wins (a parallel retry gets that one back), and an expired key is used again from the start.
-- The constraints refuse anything but a 2xx answer to a POST, PUT or DELETE under /api/v1/.
CREATE FUNCTION public.save_idempotent_response(
  p_key text, p_method text, p_path text, p_body_hash text, p_status integer, p_response jsonb
)
RETURNS TABLE (method text, path text, body_hash text, status integer, response jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app.require_idempotency_user();
  INSERT INTO public.api_idempotency AS i (tenant_id, user_id, key, method, path, body_hash, status, response)
  VALUES (app.tenant_id(), auth.uid(), p_key, p_method, p_path, p_body_hash, p_status, p_response)
  ON CONFLICT (user_id, key) DO UPDATE
    SET tenant_id = EXCLUDED.tenant_id, method = EXCLUDED.method, path = EXCLUDED.path,
        body_hash = EXCLUDED.body_hash, status = EXCLUDED.status, response = EXCLUDED.response,
        created_at = now(), expires_at = now() + interval '30 days', deleted_at = NULL
    WHERE i.expires_at <= now() OR i.deleted_at IS NOT NULL;
  RETURN QUERY SELECT * FROM public.idempotent_response(p_key);
END
$$;
--> statement-breakpoint

-- 2. Removing a wrong photo before submit. The technician removes their own photos (office
--    staff any photo) while the order is in progress. Soft delete, audited; the object stays
--    in Storage until the scheduled jobs module removes the objects of removed photos. A reading
--    that used the photo loses it, so submit asks for a new meter photo (FA-26). Repeating the
--    call is a no-op. Technicians lose the outright DELETE on photo rows (policy above).
CREATE FUNCTION public.remove_work_order_photo(p_id uuid, p_photo_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.report_order(p_id);
  ph public.photo;
BEGIN
  IF o.status <> 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO ph FROM public.photo p WHERE p.id = p_photo_id AND p.work_order_id = o.id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Photo not found' USING ERRCODE = 'P0002';
  END IF;
  IF ph.deleted_at IS NOT NULL THEN
    RETURN 'removed';
  END IF;
  IF app.staff_role() = 'technician' AND ph.uploaded_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only your own photos can be removed' USING ERRCODE = '42501';
  END IF;
  UPDATE public.photo SET deleted_at = now(), updated_at = now() WHERE id = ph.id;
  UPDATE public.meter_reading SET photo_id = NULL WHERE work_order_id = o.id AND photo_id = ph.id;
  PERFORM app.write_audit(
    o.tenant_id, 'photo', ph.id, 'delete',
    jsonb_build_object(
      'work_order_id', o.id, 'answer_id', ph.answer_id, 'room_id', ph.room_id,
      'storage_path', ph.storage_path, 'uploaded_by', ph.uploaded_by, 'taken_at', ph.taken_at
    ),
    NULL
  );
  RETURN 'removed';
END
$$;
--> statement-breakpoint

-- 3. A removed photo no longer counts: submit_work_order as in 0030, except that a removed
--    photo no longer satisfies an item that needs one (it already did not for meter readings).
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
     AND NOT EXISTS (SELECT 1 FROM public.photo p WHERE p.answer_id = a.id AND p.deleted_at IS NULL);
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
--> statement-breakpoint
-- Owners: the photo count of a published report leaves removed photos out, as
-- owner_report_photo already does. Otherwise as in 0016 (same columns, same grants).
CREATE OR REPLACE VIEW public.owner_report WITH (security_barrier) AS
SELECT w.id, w.property_id, w.type, w.window_from AS scheduled_from, w.window_to AS scheduled_to,
       w.started_at, w.finished_at AS completed_at, w.published_at, w.owner_note,
       EXISTS (SELECT 1 FROM public.checklist_answer a WHERE a.work_order_id = w.id AND a.result = 'issue') AS has_findings,
       (SELECT count(*)::integer FROM public.photo p WHERE p.work_order_id = w.id AND p.deleted_at IS NULL) AS photo_count
  FROM public.work_order w
 WHERE w.published_at IS NOT NULL
   AND w.status IN ('reviewed', 'invoiced')
   AND w.deleted_at IS NULL
   AND w.tenant_id = app.tenant_id()
   AND app.is_property_member(w.property_id);
--> statement-breakpoint

-- 4. Which of the given orders were cancelled while still assigned to the calling technician:
--    the field app keeps the data of an order it no longer sees (evidence of the visit) and may
--    offer to discard it only for a cancelled order. Reassigned, deleted or unknown orders, and
--    other people's, stay unnamed. At most 200 ids per call.
CREATE FUNCTION public.field_cancelled_orders(p_ids uuid[]) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF coalesce(cardinality(p_ids), 0) > 200 THEN
    RAISE EXCEPTION 'Too many work orders' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT w.id FROM public.work_order w
     WHERE w.id = ANY (p_ids)
       AND w.tenant_id = app.tenant_id()
       AND app.technician_access_enabled() AND app.staff_role() = 'technician'
       AND w.technician_id = auth.uid()
       AND w.status = 'cancelled'
       AND w.deleted_at IS NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.require_idempotency_user() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.idempotent_response(text), public.save_idempotent_response(text, text, text, text, integer, jsonb), public.remove_work_order_photo(uuid, uuid), public.field_cancelled_orders(uuid[]) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.idempotent_response(text), public.save_idempotent_response(text, text, text, text, integer, jsonb), public.remove_work_order_photo(uuid, uuid), public.field_cancelled_orders(uuid[]) TO authenticated;
