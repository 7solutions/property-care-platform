CREATE TYPE "public"."asset_type" AS ENUM('boiler', 'air_conditioner', 'furnace', 'heat_pump', 'water_heater', 'other');--> statement-breakpoint
CREATE TYPE "public"."inspection_kind" AS ENUM('initial');--> statement-breakpoint
CREATE TYPE "public"."inspection_status" AS ENUM('draft', 'completed');--> statement-breakpoint
CREATE TYPE "public"."property_feature" AS ENUM('garden', 'pool', 'boiler_room', 'garage', 'basement', 'fireplace', 'solar_panels');--> statement-breakpoint
CREATE TYPE "public"."property_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TYPE "public"."property_type" AS ENUM('house', 'apartment', 'holiday_home', 'other');--> statement-breakpoint
CREATE TYPE "public"."room_condition" AS ENUM('good', 'attention', 'defect');--> statement-breakpoint
CREATE TABLE "asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"type" "asset_type" NOT NULL,
	"make_model" text,
	"installed_year" integer,
	"warranty_until" date,
	"last_service_on" date,
	"notes" text,
	CONSTRAINT "asset_installed_year_range" CHECK ("asset"."installed_year" between 1900 and 2100)
);
--> statement-breakpoint
ALTER TABLE "asset" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inspection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"kind" "inspection_kind" DEFAULT 'initial' NOT NULL,
	"status" "inspection_status" DEFAULT 'draft' NOT NULL,
	"inspected_on" date,
	"installations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"meters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"risks" text,
	"notes" text,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	CONSTRAINT "inspection_id_property_unique" UNIQUE("id","property_id"),
	CONSTRAINT "inspection_completed_has_date" CHECK ("inspection"."status" <> 'completed' or "inspection"."inspected_on" is not null)
);
--> statement-breakpoint
ALTER TABLE "inspection" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inspection_addendum" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"inspection_id" uuid NOT NULL,
	"text" text NOT NULL,
	"author_id" uuid NOT NULL,
	CONSTRAINT "inspection_addendum_text_length" CHECK (length("inspection_addendum"."text") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "inspection_addendum" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inspection_room" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"inspection_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"room_name" text,
	"condition" "room_condition",
	"note" text,
	CONSTRAINT "inspection_room_unique" UNIQUE("inspection_id","room_id")
);
--> statement-breakpoint
ALTER TABLE "inspection_room" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"inspection_id" uuid NOT NULL,
	"room_id" uuid,
	"storage_path" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"taken_at" timestamp with time zone,
	"uploaded_by" uuid,
	CONSTRAINT "photo_storage_path_unique" UNIQUE("storage_path"),
	CONSTRAINT "photo_size_positive" CHECK ("photo"."size_bytes" > 0),
	CONSTRAINT "photo_content_type" CHECK ("photo"."content_type" in ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
ALTER TABLE "photo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "property" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"customer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"street" text NOT NULL,
	"postal_code" text,
	"city" text NOT NULL,
	"area" text,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"type" "property_type" DEFAULT 'house' NOT NULL,
	"living_area_m2" integer,
	"plot_area_m2" integer,
	"features" "property_feature"[] DEFAULT '{}' NOT NULL,
	"status" "property_status" DEFAULT 'active' NOT NULL,
	"notes" text,
	"search_text" text GENERATED ALWAYS AS (translate(coalesce(name, '') || ' ' || coalesce(street, '') || ' ' || coalesce(postal_code, '') || ' ' || coalesce(city, '') || ' ' || coalesce(area, ''), 'ČĆŠŽĐčćšžđ', 'CCSZDccszd')) STORED NOT NULL,
	CONSTRAINT "property_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "property_latitude_range" CHECK ("property"."latitude" between -90 and 90),
	CONSTRAINT "property_longitude_range" CHECK ("property"."longitude" between -180 and 180),
	CONSTRAINT "property_gps_pair" CHECK (("property"."latitude" is null) = ("property"."longitude" is null)),
	CONSTRAINT "property_living_area_positive" CHECK ("property"."living_area_m2" > 0),
	CONSTRAINT "property_plot_area_positive" CHECK ("property"."plot_area_m2" > 0)
);
--> statement-breakpoint
ALTER TABLE "property" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "property_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"key_location" text,
	"door_code" text,
	"alarm_code" text,
	"neighbour_name" text,
	"neighbour_phone" text,
	"notes" text
);
--> statement-breakpoint
ALTER TABLE "property_access" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "room" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "room_id_property_unique" UNIQUE("id","property_id")
);
--> statement-breakpoint
ALTER TABLE "room" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_completed_by_tenant_id_profiles_id_tenant_id_fk" FOREIGN KEY ("completed_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_addendum" ADD CONSTRAINT "inspection_addendum_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_addendum" ADD CONSTRAINT "inspection_addendum_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_addendum" ADD CONSTRAINT "inspection_addendum_inspection_id_property_id_inspection_id_property_id_fk" FOREIGN KEY ("inspection_id","property_id") REFERENCES "public"."inspection"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_addendum" ADD CONSTRAINT "inspection_addendum_author_id_tenant_id_profiles_id_tenant_id_fk" FOREIGN KEY ("author_id","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_room" ADD CONSTRAINT "inspection_room_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_room" ADD CONSTRAINT "inspection_room_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_room" ADD CONSTRAINT "inspection_room_inspection_id_property_id_inspection_id_property_id_fk" FOREIGN KEY ("inspection_id","property_id") REFERENCES "public"."inspection"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_room" ADD CONSTRAINT "inspection_room_room_id_property_id_room_id_property_id_fk" FOREIGN KEY ("room_id","property_id") REFERENCES "public"."room"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_inspection_id_property_id_inspection_id_property_id_fk" FOREIGN KEY ("inspection_id","property_id") REFERENCES "public"."inspection"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_room_id_property_id_room_id_property_id_fk" FOREIGN KEY ("room_id","property_id") REFERENCES "public"."room"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_uploaded_by_tenant_id_profiles_id_tenant_id_fk" FOREIGN KEY ("uploaded_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_customer_id_tenant_id_customer_id_tenant_id_fk" FOREIGN KEY ("customer_id","tenant_id") REFERENCES "public"."customer"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_access" ADD CONSTRAINT "property_access_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_access" ADD CONSTRAINT "property_access_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_property_idx" ON "asset" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_initial_unique" ON "inspection" USING btree ("property_id") WHERE "inspection"."kind" = 'initial' and "inspection"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "inspection_addendum_inspection_idx" ON "inspection_addendum" USING btree ("inspection_id");--> statement-breakpoint
CREATE INDEX "photo_inspection_idx" ON "photo" USING btree ("inspection_id");--> statement-breakpoint
CREATE INDEX "property_customer_idx" ON "property" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "property_access_property_unique" ON "property_access" USING btree ("property_id") WHERE "property_access"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "room_property_idx" ON "room" USING btree ("property_id");--> statement-breakpoint
CREATE POLICY "asset_select" ON "asset" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_property_member(property_id))));--> statement-breakpoint
CREATE POLICY "asset_insert" ON "asset" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "asset_update" ON "asset" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "inspection_select" ON "inspection" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_completed_inspection_member(id)));--> statement-breakpoint
CREATE POLICY "inspection_insert" ON "inspection" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "inspection_update" ON "inspection" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "inspection_addendum_select" ON "inspection_addendum" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_completed_inspection_member(inspection_id)));--> statement-breakpoint
CREATE POLICY "inspection_addendum_insert" ON "inspection_addendum" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin' and author_id = auth.uid());--> statement-breakpoint
CREATE POLICY "inspection_room_select" ON "inspection_room" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_completed_inspection_member(inspection_id)));--> statement-breakpoint
CREATE POLICY "inspection_room_insert" ON "inspection_room" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "inspection_room_update" ON "inspection_room" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "photo_select" ON "photo" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_completed_inspection_member(inspection_id)));--> statement-breakpoint
CREATE POLICY "photo_insert" ON "photo" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "photo_delete" ON "photo" AS PERMISSIVE FOR DELETE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "property_select" ON "property" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_customer_member(customer_id))));--> statement-breakpoint
CREATE POLICY "property_insert" ON "property" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "property_update" ON "property" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "property_access_select" ON "property_access" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "property_access_insert" ON "property_access" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "property_access_update" ON "property_access" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "room_select" ON "room" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_property_member(property_id))));--> statement-breakpoint
CREATE POLICY "room_insert" ON "room" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "room_update" ON "room" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));
--> statement-breakpoint

-- 1. Privileges, the same under every Supabase default (see 0005): start from nothing.
REVOKE ALL ON TABLE public.property, public.property_access, public.room, public.asset, public.inspection, public.inspection_room, public.photo, public.inspection_addendum FROM anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.property, public.property_access, public.room, public.asset, public.inspection, public.inspection_room TO authenticated;
--> statement-breakpoint
-- Photos are added and removed, never edited; addenda are only added.
GRANT SELECT, INSERT, DELETE ON TABLE public.photo TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.inspection_addendum TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.property, public.property_access, public.room, public.asset, public.inspection, public.inspection_room, public.photo TO service_role;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.inspection_addendum TO service_role;
--> statement-breakpoint

-- 2. updated_at, and id/tenant_id never change (as for the tables in 0002).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.property FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.property_access FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.room FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.asset FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.inspection FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.inspection_room FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.property FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.property_access FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.room FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.asset FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.inspection FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.inspection_room FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.photo FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint

-- 3. Rows stay with their parent: a property with its customer, rooms, equipment, access
--    details and inspection records with their property (no history moves to a new owner).
CREATE FUNCTION app.prevent_column_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  col text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF (to_jsonb(NEW) -> col) IS DISTINCT FROM (to_jsonb(OLD) -> col) THEN
      RAISE EXCEPTION '% of % cannot be changed', col, TG_TABLE_NAME USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.property FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('customer_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.property_access FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.room FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.asset FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.inspection FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'kind');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.inspection_room FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'inspection_id', 'room_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.photo FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('property_id', 'inspection_id', 'storage_path');
--> statement-breakpoint

-- 4. Deleting a property is a soft delete for admins only (trigger from 0006).
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.property FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint

-- 5. Audit (rule 7): status and deletion of properties and inspections (completion), and
--    which access details changed, never the codes themselves (admins read the audit log).
CREATE FUNCTION app.audit_status_and_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  old_values jsonb := '{}'::jsonb;
  new_values jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.write_audit(NEW.tenant_id, TG_TABLE_NAME, NEW.id, 'insert', NULL,
      jsonb_build_object('status', NEW.status, 'deleted_at', NEW.deleted_at));
    RETURN NULL;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    old_values := old_values || jsonb_build_object('status', OLD.status);
    new_values := new_values || jsonb_build_object('status', NEW.status);
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    old_values := old_values || jsonb_build_object('deleted_at', OLD.deleted_at);
    new_values := new_values || jsonb_build_object('deleted_at', NEW.deleted_at);
  END IF;
  IF old_values <> '{}'::jsonb THEN
    PERFORM app.write_audit(NEW.tenant_id, TG_TABLE_NAME, NEW.id, 'update', old_values, new_values);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_status_and_deletion() FROM public;
--> statement-breakpoint
CREATE TRIGGER audit_status_and_deletion AFTER INSERT OR UPDATE OF status, deleted_at ON public.property FOR EACH ROW EXECUTE FUNCTION app.audit_status_and_deletion();
--> statement-breakpoint
CREATE TRIGGER audit_status_and_deletion AFTER INSERT OR UPDATE OF status, deleted_at ON public.inspection FOR EACH ROW EXECUTE FUNCTION app.audit_status_and_deletion();
--> statement-breakpoint
CREATE FUNCTION app.audit_property_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  fields text[] := ARRAY['key_location', 'door_code', 'alarm_code', 'neighbour_name', 'neighbour_phone', 'notes', 'deleted_at'];
  changed text[] := '{}';
  old_row jsonb := '{}'::jsonb;
  new_row jsonb := to_jsonb(NEW);
  f text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
  END IF;
  FOREACH f IN ARRAY fields LOOP
    IF (old_row -> f) IS DISTINCT FROM (new_row -> f)
       AND NOT (TG_OP = 'INSERT' AND new_row -> f = 'null'::jsonb) THEN
      changed := changed || f;
    END IF;
  END LOOP;
  IF cardinality(changed) > 0 THEN
    PERFORM app.write_audit(NEW.tenant_id, 'property_access', NEW.id,
      (CASE WHEN TG_OP = 'INSERT' THEN 'insert' ELSE 'update' END)::public.audit_action,
      NULL, jsonb_build_object('changed', to_jsonb(changed)));
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_property_access() FROM public;
--> statement-breakpoint
CREATE TRIGGER audit_property_access AFTER INSERT OR UPDATE ON public.property_access FOR EACH ROW EXECUTE FUNCTION app.audit_property_access();
--> statement-breakpoint

-- 6. The initial inspection: starts as a draft; completing it records when and by whom and
--    copies every active room (with its name) into the record; afterwards it is locked for
--    every role, including the service role and the table owner.
CREATE FUNCTION app.inspection_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'completed' THEN
      RAISE EXCEPTION 'An inspection starts as a draft' USING ERRCODE = '42501';
    END IF;
    NEW.completed_at := NULL;
    NEW.completed_by := NULL;
    RETURN NEW;
  END IF;
  IF OLD.status = 'completed' THEN
    RAISE EXCEPTION 'A completed inspection cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.status = 'completed' THEN
    NEW.completed_at := now();
    NEW.completed_by := coalesce(auth.uid(), nullif(current_setting('app.actor_id', true), '')::uuid);
    INSERT INTO public.inspection_room (tenant_id, property_id, inspection_id, room_id)
    SELECT r.tenant_id, r.property_id, NEW.id, r.id
    FROM public.room r
    WHERE r.property_id = NEW.property_id AND r.deleted_at IS NULL
    ON CONFLICT (inspection_id, room_id) DO NOTHING;
    UPDATE public.inspection_room ir SET room_name = r.name
    FROM public.room r
    WHERE ir.inspection_id = NEW.id AND r.id = ir.room_id;
  ELSE
    NEW.completed_at := NULL;
    NEW.completed_by := NULL;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.inspection_lock() FROM public;
--> statement-breakpoint
CREATE TRIGGER inspection_lock BEFORE INSERT OR UPDATE OR DELETE ON public.inspection FOR EACH ROW EXECUTE FUNCTION app.inspection_lock();
--> statement-breakpoint
CREATE FUNCTION app.inspection_child_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  parent uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    parent := OLD.inspection_id;
  ELSE
    parent := NEW.inspection_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.inspection i WHERE i.id = parent AND i.status = 'completed') THEN
    RAISE EXCEPTION 'A completed inspection cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.inspection_child_lock() FROM public;
--> statement-breakpoint
CREATE TRIGGER inspection_child_lock BEFORE INSERT OR UPDATE OR DELETE ON public.inspection_room FOR EACH ROW EXECUTE FUNCTION app.inspection_child_lock();
--> statement-breakpoint
CREATE TRIGGER inspection_child_lock BEFORE INSERT OR UPDATE OR DELETE ON public.photo FOR EACH ROW EXECUTE FUNCTION app.inspection_child_lock();
--> statement-breakpoint
CREATE FUNCTION app.inspection_no_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Inspection records cannot be truncated' USING ERRCODE = '42501';
END
$$;
--> statement-breakpoint
CREATE TRIGGER inspection_no_truncate BEFORE TRUNCATE ON public.inspection FOR EACH STATEMENT EXECUTE FUNCTION app.inspection_no_truncate();
--> statement-breakpoint
CREATE TRIGGER inspection_no_truncate BEFORE TRUNCATE ON public.inspection_room FOR EACH STATEMENT EXECUTE FUNCTION app.inspection_no_truncate();
--> statement-breakpoint
CREATE TRIGGER inspection_no_truncate BEFORE TRUNCATE ON public.photo FOR EACH STATEMENT EXECUTE FUNCTION app.inspection_no_truncate();
--> statement-breakpoint
CREATE TRIGGER inspection_no_truncate BEFORE TRUNCATE ON public.inspection_addendum FOR EACH STATEMENT EXECUTE FUNCTION app.inspection_no_truncate();
--> statement-breakpoint

-- 7. A photo records who uploaded it; logged-in users cannot name someone else.
CREATE FUNCTION app.photo_set_uploader() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF current_user = 'authenticated' THEN
    NEW.uploaded_by := auth.uid();
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER photo_set_uploader BEFORE INSERT ON public.photo FOR EACH ROW EXECUTE FUNCTION app.photo_set_uploader();
--> statement-breakpoint

-- 8. Addenda: only below a completed inspection, and never changed or deleted by anyone.
CREATE FUNCTION app.inspection_addendum_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'An inspection addendum cannot be changed or deleted' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.inspection i WHERE i.id = NEW.inspection_id AND i.status = 'completed'
  ) THEN
    RAISE EXCEPTION 'An addendum can be added only to a completed inspection' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.inspection_addendum_rules() FROM public;
--> statement-breakpoint
CREATE TRIGGER inspection_addendum_rules BEFORE INSERT OR UPDATE OR DELETE ON public.inspection_addendum FOR EACH ROW EXECUTE FUNCTION app.inspection_addendum_rules();
