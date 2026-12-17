CREATE TABLE "field_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"work_order_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"raised_by" uuid NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"called_office_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	CONSTRAINT "field_alert_answer_unique" UNIQUE("answer_id"),
	CONSTRAINT "field_alert_acknowledged" CHECK (("field_alert"."acknowledged_at" is null) = ("field_alert"."acknowledged_by" is null))
);
--> statement-breakpoint
ALTER TABLE "field_alert" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "field_alert" ADD CONSTRAINT "field_alert_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_alert" ADD CONSTRAINT "field_alert_work_order_fk" FOREIGN KEY ("work_order_id","property_id") REFERENCES "public"."work_order"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_alert" ADD CONSTRAINT "field_alert_answer_fk" FOREIGN KEY ("answer_id","work_order_id") REFERENCES "public"."checklist_answer"("id","work_order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_alert" ADD CONSTRAINT "field_alert_raised_by_fk" FOREIGN KEY ("raised_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_alert" ADD CONSTRAINT "field_alert_acknowledged_by_fk" FOREIGN KEY ("acknowledged_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "field_alert_open_idx" ON "field_alert" USING btree ("tenant_id","acknowledged_at","raised_at");--> statement-breakpoint
CREATE POLICY "field_alert_select" ON "field_alert" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint

-- Field app PR 4 (decided 2026-12-15, docs/decisions.md).
-- 1. Urgent finding alerts (FA-32). The table is above. Nobody writes it directly: the trigger
--    below raises an alert, the two functions record the technician's call and the office's
--    "Preuzeto". Office staff read it (policy above). The service role may read and delete
--    (cleanup of test data on the development project).
REVOKE ALL ON TABLE public.field_alert FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.field_alert TO authenticated;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE public.field_alert TO service_role;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.field_alert FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
-- An issue saved as "urgent" by the order's technician raises one alert per answer, at once
-- (the app sends each answer as soon as it is saved, before the report is submitted). Saving
-- it again, or lowering and raising the urgency again, adds none. Office staff editing a report
-- raise none: they are the ones who would be told. Audited as an insert by the technician.
CREATE FUNCTION app.raise_field_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  alert_id uuid;
BEGIN
  IF NEW.result <> 'issue' OR NEW.urgency IS DISTINCT FROM 'urgent' OR NEW.deleted_at IS NOT NULL
     OR app.staff_role() IS DISTINCT FROM 'technician' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.field_alert (tenant_id, work_order_id, property_id, answer_id, raised_by)
  VALUES (NEW.tenant_id, NEW.work_order_id, NEW.property_id, NEW.id, auth.uid())
  ON CONFLICT ON CONSTRAINT field_alert_answer_unique DO NOTHING
  RETURNING id INTO alert_id;
  IF alert_id IS NOT NULL THEN
    PERFORM app.write_audit(NEW.tenant_id, 'field_alert', alert_id, 'insert', NULL,
      jsonb_build_object('workOrderId', NEW.work_order_id, 'answerId', NEW.id, 'urgency', 'urgent'));
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.raise_field_alert() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER raise_field_alert AFTER INSERT OR UPDATE OF result, urgency ON public.checklist_answer FOR EACH ROW EXECUTE FUNCTION app.raise_field_alert();
--> statement-breakpoint
-- The technician tapped "Pozovi kancelariju" in the app's urgent prompt. Only the order's
-- technician while the order is open. The first call is kept (a retried command or a second
-- tap changes nothing); a time from the future (a wrong phone clock) is taken as now. Returns
-- the recorded time, or NULL when the answer has no alert (no longer urgent): nothing to do.
CREATE FUNCTION public.record_urgent_call(p_id uuid, p_item_id uuid, p_room_id uuid, p_called_at timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.open_assigned_order(p_id);
  alert public.field_alert;
  called timestamptz := least(coalesce(p_called_at, now()), now());
BEGIN
  IF o.id IS NULL THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT f.* INTO alert
    FROM public.field_alert f
    JOIN public.checklist_answer a ON a.id = f.answer_id
   WHERE f.work_order_id = o.id AND a.item_id = p_item_id
     AND a.room_id IS NOT DISTINCT FROM p_room_id AND f.deleted_at IS NULL
   FOR UPDATE OF f;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF alert.called_office_at IS NOT NULL THEN
    RETURN alert.called_office_at;
  END IF;
  UPDATE public.field_alert SET called_office_at = called WHERE id = alert.id;
  PERFORM app.write_audit(o.tenant_id, 'field_alert', alert.id, 'update',
    jsonb_build_object('calledOfficeAt', NULL), jsonb_build_object('calledOfficeAt', called));
  RETURN called;
END
$$;
--> statement-breakpoint
-- "Preuzeto": office staff of the tenant take an alert over. The first one is kept and audited.
CREATE FUNCTION public.acknowledge_field_alert(p_alert_id uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  alert public.field_alert;
BEGIN
  IF app.staff_role() IS NULL OR app.staff_role() NOT IN ('admin', 'dispatcher') OR app.tenant_id() IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT f.* INTO alert FROM public.field_alert f
   WHERE f.id = p_alert_id AND f.tenant_id = app.tenant_id() AND f.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alert not found' USING ERRCODE = 'P0002';
  END IF;
  IF alert.acknowledged_at IS NOT NULL THEN
    RETURN alert.acknowledged_at;
  END IF;
  UPDATE public.field_alert SET acknowledged_at = now(), acknowledged_by = auth.uid() WHERE id = alert.id;
  PERFORM app.write_audit(alert.tenant_id, 'field_alert', alert.id, 'update',
    jsonb_build_object('acknowledgedAt', NULL), jsonb_build_object('acknowledgedAt', now(), 'acknowledgedBy', auth.uid()));
  RETURN now();
END
$$;
--> statement-breakpoint
-- 2. The last published visits of the order's property (field app, order detail), for the
--    order's technician while the order is open: at most 3, newest first, the order itself left
--    out. A restricted view: what was found (as the owner sees it) and the meter readings; no
--    prices, no internal or owner notes, no technician, no access details.
CREATE FUNCTION public.field_recent_visits(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.open_assigned_order(p_id);
BEGIN
  IF o.id IS NULL THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(v.visit ORDER BY v.completed DESC NULLS LAST, v.published DESC)
      FROM (
        SELECT w.finished_at AS completed, w.published_at AS published,
               jsonb_build_object(
                 'id', w.id,
                 'type', w.type,
                 'completedAt', w.finished_at,
                 'findings', coalesce((
                   SELECT jsonb_agg(jsonb_build_object(
                            'itemLabel', (SELECT e ->> 'text' FROM jsonb_array_elements(w.checklist) e WHERE e ->> 'id' = a.item_id::text LIMIT 1),
                            'roomName', rm.name,
                            'result', a.result,
                            'note', a.note,
                            'urgency', a.urgency,
                            'resolvedOnSite', a.resolved_on_site
                          ) ORDER BY rm.sort_order NULLS FIRST, a.created_at)
                     FROM public.checklist_answer a
                     LEFT JOIN public.room rm ON rm.id = a.room_id
                    WHERE a.work_order_id = w.id AND a.deleted_at IS NULL AND a.result <> 'ok'
                 ), '[]'::jsonb),
                 'readings', coalesce((
                   SELECT jsonb_agg(jsonb_build_object(
                            'meterId', r.meter_id,
                            'label', m.label,
                            'meterType', m.meter_type,
                            'unit', m.unit,
                            'value', r.value,
                            'readAt', r.read_at,
                            'warning', r.warning
                          ) ORDER BY m.meter_type, m.label)
                     FROM public.meter_reading r
                     JOIN public.meter m ON m.id = r.meter_id
                    WHERE r.work_order_id = w.id
                 ), '[]'::jsonb)
               ) AS visit
          FROM public.work_order w
         WHERE w.property_id = o.property_id
           AND w.tenant_id = o.tenant_id
           AND w.id <> o.id
           AND w.published_at IS NOT NULL
           AND w.status IN ('reviewed', 'invoiced')
           AND w.deleted_at IS NULL
         ORDER BY w.finished_at DESC NULLS LAST, w.published_at DESC
         LIMIT 3
      ) v
  ), '[]'::jsonb);
END
$$;
--> statement-breakpoint
-- 3. The office's phone numbers (tenant settings, key "phones"): one kind, "office", for the
--    pilot; another kind (e.g. an on-call number) is added here later. Admins set them; every
--    staff member of the tenant reads them (the field app's "Pozovi kancelariju"). A number has
--    6–15 digits, may start with + or (, and may contain spaces, (), / and -. Empty clears it.
CREATE FUNCTION public.set_tenant_phone(p_kind text, p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  previous jsonb;
  phone text := nullif(btrim(p_phone), '');
  updated jsonb;
BEGIN
  IF app.staff_role() IS DISTINCT FROM 'admin' OR app.tenant_id() IS NULL THEN
    RAISE EXCEPTION 'Only an admin can change tenant settings' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS DISTINCT FROM 'office' THEN
    RAISE EXCEPTION 'Unknown phone kind' USING ERRCODE = '22023';
  END IF;
  IF phone IS NOT NULL AND (
       phone !~ '^\+?[0-9(][0-9 ()/-]*[0-9]$'
       OR length(regexp_replace(phone, '[^0-9]', '', 'g')) NOT BETWEEN 6 AND 15
       OR length(phone) > 30) THEN
    RAISE EXCEPTION 'The phone number is not valid' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(t.settings -> 'phones', '{}'::jsonb) INTO previous
    FROM public.tenant t WHERE t.id = app.tenant_id() FOR UPDATE;
  updated := CASE WHEN phone IS NULL THEN previous - p_kind ELSE previous || jsonb_build_object(p_kind, phone) END;
  IF updated = previous THEN
    RETURN updated;
  END IF;
  UPDATE public.tenant SET settings = settings || jsonb_build_object('phones', updated) WHERE id = app.tenant_id();
  PERFORM app.write_audit(app.tenant_id(), 'tenant', app.tenant_id(), 'update',
    jsonb_build_object('phones', previous), jsonb_build_object('phones', updated));
  RETURN updated;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.tenant_phones() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((SELECT t.settings -> 'phones' FROM public.tenant t WHERE t.id = app.tenant_id()), '{}'::jsonb)
   WHERE app.staff_role() IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_urgent_call(uuid, uuid, uuid, timestamptz), public.acknowledge_field_alert(uuid), public.field_recent_visits(uuid), public.set_tenant_phone(text, text), public.tenant_phones() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_urgent_call(uuid, uuid, uuid, timestamptz), public.acknowledge_field_alert(uuid), public.field_recent_visits(uuid), public.set_tenant_phone(text, text), public.tenant_phones() TO authenticated;
