CREATE TYPE "public"."work_order_origin" AS ENUM('package', 'alarm', 'owner', 'finding', 'arrival', 'office');--> statement-breakpoint
CREATE TYPE "public"."work_order_priority" AS ENUM('low', 'normal', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."work_order_status" AS ENUM('draft', 'awaiting_approval', 'scheduled', 'in_progress', 'completed', 'reviewed', 'invoiced', 'cancelled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."work_order_type" AS ENUM('visit', 'intervention', 'arrival_preparation', 'final_cleaning', 'seasonal', 'sensor_installation', 'initial_inspection');--> statement-breakpoint
CREATE TABLE "checklist_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"work_order_type" "work_order_type" NOT NULL,
	"package_id" uuid,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "checklist_template_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "checklist_template_items_array" CHECK (jsonb_typeof("checklist_template"."items") = 'array'),
	CONSTRAINT "checklist_template_name_length" CHECK (length("checklist_template"."name") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "checklist_template" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "work_order" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"type" "work_order_type" NOT NULL,
	"status" "work_order_status" DEFAULT 'draft' NOT NULL,
	"priority" "work_order_priority" DEFAULT 'normal' NOT NULL,
	"origin" "work_order_origin" DEFAULT 'office' NOT NULL,
	"description" text,
	"window_from" timestamp with time zone,
	"window_to" timestamp with time zone,
	"technician_id" uuid,
	"contract_id" uuid,
	"visit_month" date,
	"visit_number" integer,
	"checklist_template_id" uuid,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"start_latitude" numeric(9, 6),
	"start_longitude" numeric(9, 6),
	"time_spent_minutes" integer,
	"parent_id" uuid,
	"cancel_reason" text,
	CONSTRAINT "work_order_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "work_order_visit_unique" UNIQUE("contract_id","visit_month","visit_number"),
	CONSTRAINT "work_order_window_pair" CHECK (("work_order"."window_from" is null) = ("work_order"."window_to" is null)),
	CONSTRAINT "work_order_window_order" CHECK ("work_order"."window_to" > "work_order"."window_from"),
	CONSTRAINT "work_order_visit_fields" CHECK (("work_order"."visit_month" is null and "work_order"."visit_number" is null) or ("work_order"."visit_month" is not null and "work_order"."visit_number" between 1 and 31 and "work_order"."contract_id" is not null and "work_order"."type" = 'visit' and extract(day from "work_order"."visit_month") = 1)),
	CONSTRAINT "work_order_cancel_reason" CHECK ("work_order"."status" <> 'cancelled' or length(trim(coalesce("work_order"."cancel_reason", ''))) between 1 and 500),
	CONSTRAINT "work_order_description_length" CHECK (length("work_order"."description") <= 2000),
	CONSTRAINT "work_order_checklist_array" CHECK (jsonb_typeof("work_order"."checklist") = 'array'),
	CONSTRAINT "work_order_time_spent_range" CHECK ("work_order"."time_spent_minutes" between 0 and 1440)
);
--> statement-breakpoint
ALTER TABLE "work_order" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "checklist_template" ADD CONSTRAINT "checklist_template_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template" ADD CONSTRAINT "checklist_template_package_id_tenant_id_package_id_tenant_id_fk" FOREIGN KEY ("package_id","tenant_id") REFERENCES "public"."package"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_id_property_unique" UNIQUE("id","property_id");--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_contract_fk" FOREIGN KEY ("contract_id","property_id") REFERENCES "public"."contract"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_technician_fk" FOREIGN KEY ("technician_id","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_template_fk" FOREIGN KEY ("checklist_template_id","tenant_id") REFERENCES "public"."checklist_template"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_parent_fk" FOREIGN KEY ("parent_id","tenant_id") REFERENCES "public"."work_order"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_template_active_unique" ON "checklist_template" USING btree ("tenant_id","work_order_type",coalesce("package_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "checklist_template"."active" and "checklist_template"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "work_order_property_idx" ON "work_order" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "work_order_technician_window_idx" ON "work_order" USING btree ("technician_id","window_from");--> statement-breakpoint
CREATE INDEX "work_order_window_idx" ON "work_order" USING btree ("window_from");--> statement-breakpoint
CREATE POLICY "checklist_template_select" ON "checklist_template" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "checklist_template_insert" ON "checklist_template" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "checklist_template_update" ON "checklist_template" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() = 'admin') WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "work_order_select" ON "work_order" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (app.technician_access_enabled() and app.staff_role() = 'technician' and deleted_at is null and technician_id = auth.uid() and status in ('scheduled', 'in_progress', 'completed'))));--> statement-breakpoint
CREATE POLICY "work_order_insert" ON "work_order" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "work_order_update" ON "work_order" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
ALTER POLICY "asset_select" ON "asset" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_property_member(property_id)) or (deleted_at is null and app.is_assigned_property(property_id))));--> statement-breakpoint
ALTER POLICY "property_select" ON "property" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and (app.is_customer_member(customer_id) or app.is_assigned_property(id)))));--> statement-breakpoint
ALTER POLICY "property_access_select" ON "property_access" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_open_assignment_property(property_id))));--> statement-breakpoint
ALTER POLICY "room_select" ON "room" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_property_member(property_id)) or (deleted_at is null and app.is_assigned_property(property_id))));
--> statement-breakpoint

-- 1. Privileges, the same under every Supabase default (see 0005). Rows are soft deleted; only
--    the service role may remove rows (test and import cleanup).
REVOKE ALL ON TABLE public.checklist_template, public.work_order FROM anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.checklist_template, public.work_order TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.checklist_template, public.work_order TO service_role;
--> statement-breakpoint

-- 2. updated_at, keys and columns that never change, soft delete for admins only.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.checklist_template FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.checklist_template FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'contract_id', 'visit_month', 'visit_number', 'origin');
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.checklist_template FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint

-- 3. Work order rules (decided 2026-12-07). Runs as the caller (not SECURITY DEFINER), so
--    current_user tells logged-in users from the service role and the table owner.
--    - Every caller: draft and scheduled follow the plan (scheduled once window and technician
--      are both set, §4); the technician must be an active technician of the tenant; the
--      checklist is copied from an active template of the order's type and tenant.
--    - Logged-in office staff plan drafts and scheduled orders, cancel them (with a reason, also
--      while awaiting approval) and restore cancelled ones. Field, review, quote and billing
--      statuses are never set from the portal, and orders in those statuses are not changed.
CREATE FUNCTION app.work_order_rules() RETURNS trigger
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
REVOKE ALL ON FUNCTION app.work_order_rules() FROM public;
--> statement-breakpoint
CREATE TRIGGER work_order_rules BEFORE INSERT OR UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.work_order_rules();
--> statement-breakpoint

-- 4. Audit (rule 7, function of 0011).
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.audit_columns('status', 'technician_id', 'window_from', 'window_to', 'cancel_reason', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.checklist_template FOR EACH ROW EXECUTE FUNCTION app.audit_columns('items', 'active', 'deleted_at');
--> statement-breakpoint

-- 5. Monthly visits from contracts (AP-40): each contract that runs in the month (active, or
--    ended within it) gets its package's visits per month as drafts, with the package's
--    checklist template or the default visit template. Idempotent through
--    work_order_visit_unique, which also covers cancelled and deleted visits, so they are never
--    generated again. Every month the contract touches gets all its visits (pro-rata: AP-34).
--    Runs as the caller: office staff (aal2) generate for their tenant under their policies;
--    the service role or the owner (the monthly job) for p_tenant, or every tenant when null.
CREATE FUNCTION public.generate_monthly_visits(p_month date, p_tenant uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_user boolean := current_user = 'authenticated';
  month_start date := date_trunc('month', p_month)::date;
  month_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  target_tenant uuid := p_tenant;
  created integer;
BEGIN
  IF is_user THEN
    IF app.staff_role() IS DISTINCT FROM 'admin' AND app.staff_role() IS DISTINCT FROM 'dispatcher' THEN
      RAISE EXCEPTION 'Only office staff can generate visits' USING ERRCODE = '42501';
    END IF;
    target_tenant := app.tenant_id();
  END IF;
  IF p_month IS NULL OR month_start < date_trunc('month', now() AT TIME ZONE 'Europe/Sarajevo')::date THEN
    RAISE EXCEPTION 'Visits can only be generated for this month or later' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.work_order
    (tenant_id, property_id, type, origin, contract_id, visit_month, visit_number, checklist_template_id)
  SELECT c.tenant_id, c.property_id, 'visit', 'package', c.id, month_start, n.number,
         coalesce(
           (SELECT t.id FROM public.checklist_template t
             WHERE t.tenant_id = c.tenant_id AND t.work_order_type = 'visit'
               AND t.package_id = c.package_id AND t.active AND t.deleted_at IS NULL),
           (SELECT t.id FROM public.checklist_template t
             WHERE t.tenant_id = c.tenant_id AND t.work_order_type = 'visit'
               AND t.package_id IS NULL AND t.active AND t.deleted_at IS NULL))
    FROM public.contract c
    JOIN public.property p ON p.id = c.property_id AND p.deleted_at IS NULL
    CROSS JOIN LATERAL generate_series(1, c.visits_per_month) AS n(number)
   WHERE c.deleted_at IS NULL
     AND (c.status = 'active' OR (c.status = 'ended' AND c.end_date IS NOT NULL))
     AND c.start_date <= month_end
     AND (c.end_date IS NULL OR c.end_date >= month_start)
     AND (target_tenant IS NULL OR c.tenant_id = target_tenant)
   ORDER BY c.tenant_id, c.id, n.number
  ON CONFLICT (contract_id, visit_month, visit_number) DO NOTHING;
  GET DIAGNOSTICS created = ROW_COUNT;
  RETURN created;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.generate_monthly_visits(date, uuid) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.generate_monthly_visits(date, uuid) TO authenticated, service_role;
