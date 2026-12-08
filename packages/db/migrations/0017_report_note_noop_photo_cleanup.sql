-- Two corrections to 0016, found by the end-to-end run on dev (2026-12-08).
--
-- 1. Saving the owner note again with the same text changes nothing: no row update, so the
--    report's updated_at stays and a repeated API call returns the same response (decided
--    2026-12-07: every write is idempotent by design).
CREATE OR REPLACE FUNCTION public.save_report_note(p_id uuid, p_note text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.report_order(p_id);
BEGIN
  IF NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Only office staff can edit the owner note' USING ERRCODE = '42501';
  END IF;
  IF o.status NOT IN ('in_progress', 'completed') THEN
    RAISE EXCEPTION 'The owner note can no longer be changed' USING ERRCODE = '55000';
  END IF;
  IF length(p_note) > 4000 THEN
    RAISE EXCEPTION 'The owner note is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.work_order SET owner_note = nullif(trim(p_note), '')
   WHERE id = o.id AND owner_note IS DISTINCT FROM nullif(trim(p_note), '');
  RETURN o.status::text;
END
$$;
--> statement-breakpoint
-- 2. Work order photos: the in-progress lock on removing a photo applies to logged-in users
--    only. The service role removes rows for test and import cleanup, as on every other table
--    (0016 also locked it out, which left a submitted report's photos undeletable).
CREATE OR REPLACE FUNCTION app.work_order_photo_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_caller boolean := current_user IN ('authenticated', 'service_role');
  order_id uuid;
  order_status public.work_order_status;
  answer record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.work_order_id IS NOT NULL AND current_user = 'authenticated' THEN
      SELECT w.status INTO order_status FROM public.work_order w WHERE w.id = OLD.work_order_id;
      IF order_status IS DISTINCT FROM 'in_progress' THEN
        RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
      END IF;
    END IF;
    RETURN OLD;
  END IF;
  order_id := NEW.work_order_id;
  IF order_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT w.status INTO order_status FROM public.work_order w WHERE w.id = order_id;
  IF is_caller AND order_status IS DISTINCT FROM 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  IF NEW.answer_id IS NOT NULL THEN
    SELECT a.work_order_id, a.room_id INTO answer FROM public.checklist_answer a WHERE a.id = NEW.answer_id;
    IF FOUND AND answer.work_order_id <> NEW.work_order_id THEN
      RAISE EXCEPTION 'The answer belongs to another work order' USING ERRCODE = '23503';
    END IF;
    IF FOUND AND answer.room_id IS NOT NULL THEN
      NEW.room_id := answer.room_id;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
