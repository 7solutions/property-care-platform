CREATE TYPE "public"."answer_result" AS ENUM('ok', 'issue', 'not_possible');--> statement-breakpoint
CREATE TYPE "public"."finding_urgency" AS ENUM('normal', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."meter_type" AS ENUM('electricity', 'water', 'gas');--> statement-breakpoint
CREATE TYPE "public"."meter_unit" AS ENUM('kWh', 'm3');--> statement-breakpoint
CREATE TYPE "public"."meter_warning" AS ENUM('decreased', 'unusual');--> statement-breakpoint
CREATE TYPE "public"."report_entry_channel" AS ENUM('portal', 'field_app');--> statement-breakpoint
CREATE TABLE "checklist_answer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"work_order_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"room_id" uuid,
	"result" "answer_result" NOT NULL,
	"note" text,
	"urgency" "finding_urgency",
	"resolved_on_site" boolean DEFAULT false NOT NULL,
	"finding_work_order_id" uuid,
	CONSTRAINT "checklist_answer_id_work_order_unique" UNIQUE("id","work_order_id"),
	CONSTRAINT "checklist_answer_item_room_unique" UNIQUE NULLS NOT DISTINCT("work_order_id","item_id","room_id"),
	CONSTRAINT "checklist_answer_issue_note" CHECK ("checklist_answer"."result" <> 'issue' or length(trim(coalesce("checklist_answer"."note", ''))) > 0),
	CONSTRAINT "checklist_answer_issue_fields" CHECK ("checklist_answer"."result" = 'issue' or ("checklist_answer"."urgency" is null and not "checklist_answer"."resolved_on_site")),
	CONSTRAINT "checklist_answer_note_length" CHECK (length("checklist_answer"."note") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "checklist_answer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meter" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"meter_type" "meter_type" NOT NULL,
	"label" text NOT NULL,
	"serial_number" text,
	"unit" "meter_unit" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "meter_id_property_unique" UNIQUE("id","property_id"),
	CONSTRAINT "meter_label_length" CHECK (length("meter"."label") between 1 and 60),
	CONSTRAINT "meter_serial_number_length" CHECK (length("meter"."serial_number") <= 60),
	CONSTRAINT "meter_unit_fits_type" CHECK (("meter"."meter_type" = 'electricity' and "meter"."unit" = 'kWh') or ("meter"."meter_type" = 'water' and "meter"."unit" = 'm3') or "meter"."meter_type" = 'gas')
);
--> statement-breakpoint
ALTER TABLE "meter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meter_reading" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"meter_id" uuid NOT NULL,
	"value" numeric(14, 3) NOT NULL,
	"photo_id" uuid,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"warning" "meter_warning",
	CONSTRAINT "meter_reading_one_per_visit" UNIQUE("work_order_id","meter_id"),
	CONSTRAINT "meter_reading_value_positive" CHECK ("meter_reading"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "meter_reading" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "photo" ALTER COLUMN "inspection_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "photo" ADD COLUMN "work_order_id" uuid;--> statement-breakpoint
ALTER TABLE "photo" ADD COLUMN "answer_id" uuid;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "performed_by" uuid;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "entered_by" uuid;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "entered_via" "report_entry_channel";--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "owner_note" text;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "published_by" uuid;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "reopen_reason" text;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_id_work_order_unique" UNIQUE("id","work_order_id");--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_id_property_unique" UNIQUE("id","property_id");--> statement-breakpoint
ALTER TABLE "checklist_answer" ADD CONSTRAINT "checklist_answer_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_answer" ADD CONSTRAINT "checklist_answer_work_order_fk" FOREIGN KEY ("work_order_id","property_id") REFERENCES "public"."work_order"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_answer" ADD CONSTRAINT "checklist_answer_room_fk" FOREIGN KEY ("room_id","property_id") REFERENCES "public"."room"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_answer" ADD CONSTRAINT "checklist_answer_finding_fk" FOREIGN KEY ("finding_work_order_id","tenant_id") REFERENCES "public"."work_order"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter" ADD CONSTRAINT "meter_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter" ADD CONSTRAINT "meter_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_work_order_fk" FOREIGN KEY ("work_order_id","property_id") REFERENCES "public"."work_order"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_meter_fk" FOREIGN KEY ("meter_id","property_id") REFERENCES "public"."meter"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_photo_fk" FOREIGN KEY ("photo_id","work_order_id") REFERENCES "public"."photo"("id","work_order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meter_label_unique" ON "meter" USING btree ("property_id",lower("label")) WHERE "meter"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "meter_reading_meter_read_at_idx" ON "meter_reading" USING btree ("meter_id","read_at");--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_work_order_fk" FOREIGN KEY ("work_order_id","property_id") REFERENCES "public"."work_order"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_answer_fk" FOREIGN KEY ("answer_id","work_order_id") REFERENCES "public"."checklist_answer"("id","work_order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_performed_by_fk" FOREIGN KEY ("performed_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_entered_by_fk" FOREIGN KEY ("entered_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_published_by_fk" FOREIGN KEY ("published_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "photo_work_order_idx" ON "photo" USING btree ("work_order_id");--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_parent" CHECK (("photo"."inspection_id" is null) <> ("photo"."work_order_id" is null));--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_answer_needs_work_order" CHECK ("photo"."answer_id" is null or "photo"."work_order_id" is not null);--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_owner_note_length" CHECK (length("work_order"."owner_note") <= 4000);--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_reopen_reason_length" CHECK (length("work_order"."reopen_reason") <= 500);--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_published_status" CHECK ("work_order"."published_at" is null or "work_order"."status" in ('reviewed', 'invoiced'));--> statement-breakpoint
CREATE POLICY "checklist_answer_select" ON "checklist_answer" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id)));--> statement-breakpoint
CREATE POLICY "checklist_answer_insert" ON "checklist_answer" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id)));--> statement-breakpoint
CREATE POLICY "checklist_answer_update" ON "checklist_answer" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id))) WITH CHECK (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id)));--> statement-breakpoint
CREATE POLICY "meter_select" ON "meter" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_property_member(property_id)) or (deleted_at is null and app.is_assigned_property(property_id))));--> statement-breakpoint
CREATE POLICY "meter_insert" ON "meter" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "meter_update" ON "meter" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "meter_reading_select" ON "meter_reading" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id)));--> statement-breakpoint
CREATE POLICY "meter_reading_insert" ON "meter_reading" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id)));--> statement-breakpoint
CREATE POLICY "meter_reading_update" ON "meter_reading" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id))) WITH CHECK (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_assigned_work_order(work_order_id)));--> statement-breakpoint
ALTER POLICY "photo_select" ON "photo" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_completed_inspection_member(inspection_id) or (work_order_id is not null and app.is_assigned_work_order(work_order_id))));--> statement-breakpoint
ALTER POLICY "photo_insert" ON "photo" TO authenticated WITH CHECK (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (work_order_id is not null and app.is_assigned_work_order(work_order_id))));--> statement-breakpoint
ALTER POLICY "photo_delete" ON "photo" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (work_order_id is not null and app.is_assigned_work_order(work_order_id))));--> statement-breakpoint

-- 1. Privileges, the same under every Supabase default (see 0005). Rows are never deleted by
--    logged-in users; only the service role may remove rows (test and import cleanup).
REVOKE ALL ON TABLE public.meter, public.meter_reading, public.checklist_answer FROM anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.meter, public.meter_reading, public.checklist_answer TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.meter, public.meter_reading, public.checklist_answer TO service_role;
--> statement-breakpoint

-- 2. updated_at, keys and columns that never change, soft delete for admins only.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.meter FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.meter_reading FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.checklist_answer FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.meter FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.meter_reading FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.checklist_answer FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.meter FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.meter_reading FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'work_order_id', 'meter_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.checklist_answer FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'work_order_id', 'item_id', 'room_id');
--> statement-breakpoint
DROP TRIGGER prevent_column_change ON public.photo;
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.photo FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'inspection_id', 'work_order_id', 'answer_id', 'storage_path');
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.meter FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.meter_reading FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.checklist_answer FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint

-- 3. Report rows are written only while their work order is in progress. The triggers run as
--    the caller: logged-in users and the service role are held to the lock; the report
--    functions below (SECURITY DEFINER, running as the owner) and migrations are not.
--    Answers: the item must be on the order's checklist copy, with a room exactly when the item
--    is checked per room; urgency and "resolved on site" belong to issues only.
CREATE FUNCTION app.checklist_answer_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_caller boolean := current_user IN ('authenticated', 'service_role');
  o record;
  item jsonb;
BEGIN
  SELECT w.status, w.checklist, w.property_id INTO o
    FROM public.work_order w WHERE w.id = NEW.work_order_id AND w.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  IF is_caller AND o.status <> 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  NEW.property_id := o.property_id;

  SELECT e INTO item FROM jsonb_array_elements(o.checklist) e WHERE e ->> 'id' = NEW.item_id::text;
  IF item IS NULL THEN
    RAISE EXCEPTION 'The item is not on this work order''s checklist' USING ERRCODE = '23514';
  END IF;
  IF coalesce((item ->> 'perRoom')::boolean, false) THEN
    IF NEW.room_id IS NULL THEN
      RAISE EXCEPTION 'This checklist item is answered per room' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.room_id IS NOT NULL THEN
    RAISE EXCEPTION 'This checklist item is not answered per room' USING ERRCODE = '23514';
  END IF;

  NEW.note := nullif(trim(NEW.note), '');
  IF NEW.result = 'issue' THEN
    NEW.urgency := coalesce(NEW.urgency, 'normal');
  ELSE
    NEW.urgency := NULL;
    NEW.resolved_on_site := false;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Readings: the meter must be active (an unknown or foreign meter fails its foreign key);
-- the FA-26 warning is always computed here, never taken from the client.
CREATE FUNCTION app.meter_reading_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_caller boolean := current_user IN ('authenticated', 'service_role');
  o record;
  meter_active boolean;
BEGIN
  SELECT w.status, w.property_id INTO o
    FROM public.work_order w WHERE w.id = NEW.work_order_id AND w.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  IF is_caller AND o.status <> 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  NEW.property_id := o.property_id;

  IF TG_OP = 'INSERT' THEN
    SELECT m.active AND m.deleted_at IS NULL INTO meter_active
      FROM public.meter m WHERE m.id = NEW.meter_id AND m.property_id = NEW.property_id;
    IF FOUND AND NOT meter_active THEN
      RAISE EXCEPTION 'The meter is not active' USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.warning := app.meter_warning(NEW.meter_id, NEW.value, NEW.read_at, NEW.id)::public.meter_warning;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Work order photos: added or removed only while the order is in progress; an answer must be
-- of the same order (the foreign key enforces it too; this gives the clear message), and the
-- photo takes over the answer's room. Inspection photos are left to inspection_child_lock.
CREATE FUNCTION app.work_order_photo_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_caller boolean := current_user IN ('authenticated', 'service_role');
  order_id uuid;
  order_status public.work_order_status;
  answer record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    order_id := OLD.work_order_id;
  ELSE
    order_id := NEW.work_order_id;
  END IF;
  IF order_id IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  SELECT w.status INTO order_status FROM public.work_order w WHERE w.id = order_id;
  IF is_caller AND order_status IS DISTINCT FROM 'in_progress' THEN
    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.checklist_answer_rules(), app.meter_reading_rules(), app.work_order_photo_rules() FROM public;
--> statement-breakpoint
CREATE TRIGGER checklist_answer_rules BEFORE INSERT OR UPDATE ON public.checklist_answer FOR EACH ROW EXECUTE FUNCTION app.checklist_answer_rules();
--> statement-breakpoint
CREATE TRIGGER meter_reading_rules BEFORE INSERT OR UPDATE ON public.meter_reading FOR EACH ROW EXECUTE FUNCTION app.meter_reading_rules();
--> statement-breakpoint
CREATE TRIGGER work_order_photo_rules BEFORE INSERT OR UPDATE OR DELETE ON public.photo FOR EACH ROW EXECUTE FUNCTION app.work_order_photo_rules();
--> statement-breakpoint

-- 4. Work order rules of 0014, plus: logged-in users never write the report fields; the
--    report functions below set them (decided 2026-12-07).
CREATE OR REPLACE FUNCTION app.work_order_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_user boolean := current_user = 'authenticated';
  unchanged boolean;
  template_items jsonb;
BEGIN
  -- Logged-in users other than office staff are refused by the policies; let them report it.
  IF is_user AND app.staff_role() IS DISTINCT FROM 'admin' AND app.staff_role() IS DISTINCT FROM 'dispatcher' THEN
    RETURN NEW;
  END IF;

  IF is_user THEN
    IF TG_OP = 'INSERT' THEN
      IF num_nonnulls(NEW.performed_by, NEW.entered_by, NEW.entered_via, NEW.owner_note, NEW.published_at,
                      NEW.published_by, NEW.reopen_reason, NEW.started_at, NEW.finished_at,
                      NEW.time_spent_minutes, NEW.start_latitude, NEW.start_longitude) > 0 THEN
        RAISE EXCEPTION 'Report fields are set through the report steps' USING ERRCODE = '42501';
      END IF;
    ELSIF (NEW.performed_by, NEW.entered_by, NEW.entered_via, NEW.owner_note, NEW.published_at,
           NEW.published_by, NEW.reopen_reason, NEW.started_at, NEW.finished_at,
           NEW.time_spent_minutes, NEW.start_latitude, NEW.start_longitude)
          IS DISTINCT FROM
          (OLD.performed_by, OLD.entered_by, OLD.entered_via, OLD.owner_note, OLD.published_at,
           OLD.published_by, OLD.reopen_reason, OLD.started_at, OLD.finished_at,
           OLD.time_spent_minutes, OLD.start_latitude, OLD.start_longitude) THEN
      RAISE EXCEPTION 'Report fields are set through the report steps' USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF NEW.status NOT IN ('draft', 'scheduled') THEN
        RAISE EXCEPTION 'This status change is not allowed' USING ERRCODE = '42501';
      END IF;
    ELSE
      -- Only deleted_at (and updated_at) differ: a soft delete, guarded by guard_soft_delete.
      unchanged := (to_jsonb(NEW) - 'deleted_at' - 'updated_at') = (to_jsonb(OLD) - 'deleted_at' - 'updated_at');
      IF OLD.status = 'cancelled' THEN
        IF NEW.status = 'cancelled' AND NOT unchanged THEN
          RAISE EXCEPTION 'A cancelled work order can only be restored' USING ERRCODE = '42501';
        ELSIF NEW.status NOT IN ('cancelled', 'draft', 'scheduled') THEN
          RAISE EXCEPTION 'This status change is not allowed' USING ERRCODE = '42501';
        END IF;
      ELSIF OLD.status = 'awaiting_approval' AND NEW.status = 'cancelled' THEN
        NULL;
      ELSIF OLD.status NOT IN ('draft', 'scheduled') THEN
        IF NOT unchanged THEN
          RAISE EXCEPTION 'This work order can no longer be changed in the portal' USING ERRCODE = '42501';
        END IF;
      ELSIF NEW.status NOT IN ('draft', 'scheduled', 'cancelled') THEN
        RAISE EXCEPTION 'This status change is not allowed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- The plan decides between draft and scheduled; a restored order has no cancel reason.
  IF NEW.status IN ('draft', 'scheduled') THEN
    NEW.status := CASE
      WHEN NEW.window_from IS NOT NULL AND NEW.technician_id IS NOT NULL THEN 'scheduled'
      ELSE 'draft'
    END;
    NEW.cancel_reason := NULL;
  END IF;

  IF NEW.technician_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.technician_id IS DISTINCT FROM OLD.technician_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.technician_id AND p.tenant_id = NEW.tenant_id
         AND p.role = 'technician' AND p.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'The technician must be an active technician of this tenant' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- The checklist is a copy of the template's items; nobody writes it directly.
  IF TG_OP = 'INSERT'
     OR NEW.checklist_template_id IS DISTINCT FROM OLD.checklist_template_id
     OR NEW.type IS DISTINCT FROM OLD.type THEN
    IF NEW.checklist_template_id IS NULL THEN
      NEW.checklist := '[]'::jsonb;
    ELSE
      SELECT t.items INTO template_items
        FROM public.checklist_template t
       WHERE t.id = NEW.checklist_template_id AND t.tenant_id = NEW.tenant_id
         AND t.work_order_type = NEW.type AND t.active AND t.deleted_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'The checklist template is not available' USING ERRCODE = '23503';
      END IF;
      NEW.checklist := template_items;
    END IF;
  ELSE
    NEW.checklist := OLD.checklist;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- 5. Audit (rule 7): the work order's audit gains the performer, the owner note, publishing and
--    the reason of a return for correction; meters are audited too.
DROP TRIGGER audit_columns ON public.work_order;
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.audit_columns('status', 'technician_id', 'window_from', 'window_to', 'cancel_reason', 'performed_by', 'owner_note', 'published_at', 'reopen_reason', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.meter FOR EACH ROW EXECUTE FUNCTION app.audit_columns('label', 'serial_number', 'unit', 'active', 'deleted_at');
--> statement-breakpoint

-- 6. The report steps (§4: scheduled → in progress → completed → reviewed). SECURITY DEFINER,
--    so they may set the report fields and statuses the work order rules refuse to logged-in
--    users; each checks the caller itself through app.report_order: office staff (aal2) of the
--    tenant, or the assigned technician once technician access is switched on. Everyone else
--    gets "Work order not found". Every step is idempotent: repeated after it succeeded, it
--    returns the current status instead of an error (the field app retries; decided
--    2026-12-07, docs/decisions.md).
CREATE FUNCTION app.report_order(p_id uuid) RETURNS public.work_order
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order;
BEGIN
  SELECT * INTO o FROM public.work_order w
   WHERE w.id = p_id AND w.tenant_id = app.tenant_id() AND w.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(
       app.staff_role() IN ('admin', 'dispatcher')
       OR (app.technician_access_enabled() AND app.staff_role() = 'technician'
           AND o.technician_id = auth.uid() AND o.status IN ('scheduled', 'in_progress', 'completed')),
       false
     ) THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN o;
END
$$;
--> statement-breakpoint
-- In progress. The office (pilot) names the technician who did the visit, by default the
-- assigned one; the field app's technician is the performer. Both record who entered it.
CREATE FUNCTION public.start_work_order(
  p_id uuid, p_performed_by uuid DEFAULT NULL, p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.report_order(p_id);
  is_office boolean := coalesce(app.staff_role() IN ('admin', 'dispatcher'), false);
  performer uuid;
BEGIN
  IF o.status IN ('in_progress', 'completed', 'reviewed', 'invoiced') THEN
    RETURN o.status::text;
  END IF;
  IF o.status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only a scheduled work order can be started' USING ERRCODE = '55000';
  END IF;
  IF (p_latitude IS NULL) <> (p_longitude IS NULL)
     OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'The position is not valid' USING ERRCODE = '22023';
  END IF;
  performer := CASE WHEN is_office THEN coalesce(p_performed_by, o.technician_id) ELSE auth.uid() END;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = performer AND p.tenant_id = o.tenant_id AND p.role = 'technician' AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The technician must be an active technician of this tenant' USING ERRCODE = '23514';
  END IF;
  UPDATE public.work_order
     SET status = 'in_progress', started_at = now(), performed_by = performer, entered_by = auth.uid(),
         entered_via = CASE WHEN is_office THEN 'portal' ELSE 'field_app' END::public.report_entry_channel,
         start_latitude = p_latitude, start_longitude = p_longitude
   WHERE id = o.id;
  RETURN 'in_progress';
END
$$;
--> statement-breakpoint
-- Answers and readings are saved as the caller (RLS and the triggers above apply); a batch can
-- be sent again: answers are keyed by item and room, readings by the client's id.
CREATE FUNCTION public.save_checklist_answers(p_id uuid, p_answers jsonb) RETURNS integer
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
  INSERT INTO public.checklist_answer
    (tenant_id, work_order_id, property_id, item_id, room_id, result, note, urgency, resolved_on_site)
  SELECT o.tenant_id, o.id, o.property_id, (e ->> 'itemId')::uuid, nullif(e ->> 'roomId', '')::uuid,
         (e ->> 'result')::public.answer_result, e ->> 'note', nullif(e ->> 'urgency', '')::public.finding_urgency,
         coalesce((e ->> 'resolvedOnSite')::boolean, false)
    FROM jsonb_array_elements(p_answers) e
  ON CONFLICT ON CONSTRAINT checklist_answer_item_room_unique DO UPDATE
    SET result = EXCLUDED.result, note = EXCLUDED.note, urgency = EXCLUDED.urgency,
        resolved_on_site = EXCLUDED.resolved_on_site;
  GET DIAGNOSTICS saved = ROW_COUNT;
  RETURN saved;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.save_meter_readings(p_id uuid, p_readings jsonb) RETURNS integer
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
    SET value = EXCLUDED.value, photo_id = EXCLUDED.photo_id, read_at = EXCLUDED.read_at
    WHERE public.meter_reading.work_order_id = EXCLUDED.work_order_id
      AND public.meter_reading.meter_id = EXCLUDED.meter_id;
  GET DIAGNOSTICS saved = ROW_COUNT;
  IF saved < jsonb_array_length(p_readings) THEN
    RAISE EXCEPTION 'A reading id belongs to another reading' USING ERRCODE = '23505';
  END IF;
  RETURN saved;
END
$$;
--> statement-breakpoint
-- Completed (AP-44). The report must be complete: every item answered (in every room for items
-- checked per room) and a photo on every checked answer of an item that requires one. Meter
-- warnings are computed again. Each open issue (not resolved on site) becomes one proposed
-- intervention (a draft with origin "finding"); a draft whose issue was corrected away after a
-- return for correction is cancelled; one the office cancelled itself is not proposed again.
-- With the tenant setting autoPublishCleanReports (AP-45), a report without any issue (also
-- resolved ones), could-not-check item or meter warning is published at once.
CREATE FUNCTION public.submit_work_order(p_id uuid, p_time_spent_minutes integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.report_order(p_id);
  missing jsonb;
  missing_photos jsonb;
  answer record;
  finding_id uuid;
  auto_publish boolean;
BEGIN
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
  IF missing IS NOT NULL OR missing_photos IS NOT NULL THEN
    RAISE EXCEPTION 'The report is incomplete' USING ERRCODE = '23514',
      DETAIL = jsonb_build_object('missingAnswers', coalesce(missing, '[]'), 'missingPhotos', coalesce(missing_photos, '[]'))::text;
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
-- The note for the owner, edited by the office until the report is published.
CREATE FUNCTION public.save_report_note(p_id uuid, p_note text) RETURNS text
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
  UPDATE public.work_order SET owner_note = nullif(trim(p_note), '') WHERE id = o.id;
  RETURN o.status::text;
END
$$;
--> statement-breakpoint
-- Reviewed: "Objavi izvještaj vlasniku". The owner sees the report from now on (owner_report).
-- A note given here replaces the saved one; without one the saved note stays.
CREATE FUNCTION public.publish_work_order_report(p_id uuid, p_owner_note text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.report_order(p_id);
BEGIN
  IF NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Only office staff can publish a report' USING ERRCODE = '42501';
  END IF;
  IF o.status IN ('reviewed', 'invoiced') THEN
    RETURN o.status::text;
  END IF;
  IF o.status <> 'completed' THEN
    RAISE EXCEPTION 'Only a submitted report can be published' USING ERRCODE = '55000';
  END IF;
  IF length(p_owner_note) > 4000 THEN
    RAISE EXCEPTION 'The owner note is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.work_order
     SET status = 'reviewed', published_at = now(), published_by = auth.uid(),
         owner_note = CASE WHEN p_owner_note IS NULL THEN owner_note ELSE nullif(trim(p_owner_note), '') END
   WHERE id = o.id;
  RETURN 'reviewed';
END
$$;
--> statement-breakpoint
-- Return for correction: a submitted, unpublished report goes back to in progress, with a
-- reason (audited). The next submit runs all checks and findings again.
CREATE FUNCTION public.reopen_work_order(p_id uuid, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.work_order := app.report_order(p_id);
  reason text := trim(coalesce(p_reason, ''));
BEGIN
  IF NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Only office staff can return a report for correction' USING ERRCODE = '42501';
  END IF;
  IF o.status = 'in_progress' THEN
    RETURN o.status::text;
  END IF;
  IF o.status <> 'completed' THEN
    RAISE EXCEPTION 'Only a submitted report that is not published can be reopened' USING ERRCODE = '55000';
  END IF;
  IF length(reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.work_order SET status = 'in_progress', finished_at = NULL, reopen_reason = reason WHERE id = o.id;
  RETURN 'in_progress';
END
$$;
--> statement-breakpoint
-- AP-45: publish reports without findings automatically. Admins only; audited on the tenant.
CREATE FUNCTION public.set_auto_publish_clean_reports(p_enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  previous jsonb;
BEGIN
  IF app.staff_role() IS DISTINCT FROM 'admin' OR app.tenant_id() IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'Only an admin can change tenant settings' USING ERRCODE = '42501';
  END IF;
  SELECT t.settings -> 'autoPublishCleanReports' INTO previous FROM public.tenant t WHERE t.id = app.tenant_id() FOR UPDATE;
  IF previous IS NOT DISTINCT FROM to_jsonb(p_enabled) THEN
    RETURN p_enabled;
  END IF;
  UPDATE public.tenant
     SET settings = settings || jsonb_build_object('autoPublishCleanReports', p_enabled)
   WHERE id = app.tenant_id();
  PERFORM app.write_audit(app.tenant_id(), 'tenant', app.tenant_id(), 'update',
    jsonb_build_object('autoPublishCleanReports', previous), jsonb_build_object('autoPublishCleanReports', p_enabled));
  RETURN p_enabled;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.report_order(uuid) FROM public;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.start_work_order(uuid, uuid, numeric, numeric), public.save_checklist_answers(uuid, jsonb), public.save_meter_readings(uuid, jsonb), public.submit_work_order(uuid, integer), public.save_report_note(uuid, text), public.publish_work_order_report(uuid, text), public.reopen_work_order(uuid, text), public.set_auto_publish_clean_reports(boolean) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.start_work_order(uuid, uuid, numeric, numeric), public.save_checklist_answers(uuid, jsonb), public.save_meter_readings(uuid, jsonb), public.submit_work_order(uuid, integer), public.save_report_note(uuid, text), public.publish_work_order_report(uuid, text), public.reopen_work_order(uuid, text), public.set_auto_publish_clean_reports(boolean) TO authenticated;
--> statement-breakpoint

-- 7. What owners and members see of a published report (decided 2026-12-07). They have no
--    policy on work_order, checklist_answer, meter_reading or work order photos, so internal
--    fields such as work_order.description can never reach them, even through a bug in a
--    query. These views run with the owner's rights (not security_invoker), list only safe
--    columns and filter themselves: published (reviewed or invoiced), not deleted, the caller's
--    tenant, and a property the caller is an owner or member of. security_barrier keeps
--    caller-supplied conditions from running before those filters. Read-only: SELECT only.
CREATE VIEW public.owner_report WITH (security_barrier) AS
SELECT w.id, w.property_id, w.type, w.window_from AS scheduled_from, w.window_to AS scheduled_to,
       w.started_at, w.finished_at AS completed_at, w.published_at, w.owner_note,
       EXISTS (SELECT 1 FROM public.checklist_answer a WHERE a.work_order_id = w.id AND a.result = 'issue') AS has_findings,
       (SELECT count(*)::integer FROM public.photo p WHERE p.work_order_id = w.id) AS photo_count
  FROM public.work_order w
 WHERE w.published_at IS NOT NULL
   AND w.status IN ('reviewed', 'invoiced')
   AND w.deleted_at IS NULL
   AND w.tenant_id = app.tenant_id()
   AND app.is_property_member(w.property_id);
--> statement-breakpoint
CREATE VIEW public.owner_report_answer WITH (security_barrier) AS
SELECT a.id, a.work_order_id, a.room_id, rm.name AS room_name, a.item_id,
       (SELECT e ->> 'text' FROM jsonb_array_elements(w.checklist) e WHERE e ->> 'id' = a.item_id::text LIMIT 1) AS item_label,
       a.result, a.note, a.urgency, a.resolved_on_site
  FROM public.checklist_answer a
  JOIN public.work_order w ON w.id = a.work_order_id
  LEFT JOIN public.room rm ON rm.id = a.room_id
 WHERE a.deleted_at IS NULL
   AND w.published_at IS NOT NULL
   AND w.status IN ('reviewed', 'invoiced')
   AND w.deleted_at IS NULL
   AND w.tenant_id = app.tenant_id()
   AND app.is_property_member(w.property_id);
--> statement-breakpoint
CREATE VIEW public.owner_report_photo WITH (security_barrier) AS
SELECT p.id, p.work_order_id, p.room_id, p.answer_id, p.taken_at, p.storage_path, p.content_type
  FROM public.photo p
  JOIN public.work_order w ON w.id = p.work_order_id
 WHERE p.deleted_at IS NULL
   AND w.published_at IS NOT NULL
   AND w.status IN ('reviewed', 'invoiced')
   AND w.deleted_at IS NULL
   AND w.tenant_id = app.tenant_id()
   AND app.is_property_member(w.property_id);
--> statement-breakpoint
CREATE VIEW public.owner_report_meter_reading WITH (security_barrier) AS
SELECT r.id, r.work_order_id, r.meter_id, m.label AS meter_label, m.meter_type, m.unit, r.value, r.read_at, r.photo_id
  FROM public.meter_reading r
  JOIN public.meter m ON m.id = r.meter_id
  JOIN public.work_order w ON w.id = r.work_order_id
 WHERE r.deleted_at IS NULL
   AND w.published_at IS NOT NULL
   AND w.status IN ('reviewed', 'invoiced')
   AND w.deleted_at IS NULL
   AND w.tenant_id = app.tenant_id()
   AND app.is_property_member(w.property_id);
--> statement-breakpoint
REVOKE ALL ON TABLE public.owner_report, public.owner_report_answer, public.owner_report_photo, public.owner_report_meter_reading FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.owner_report, public.owner_report_answer, public.owner_report_photo, public.owner_report_meter_reading TO authenticated;
