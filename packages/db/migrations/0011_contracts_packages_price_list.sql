CREATE TYPE "public"."contract_status" AS ENUM('draft', 'active', 'ended');--> statement-breakpoint
CREATE TYPE "public"."service_unit" AS ENUM('piece', 'hour', 'visit', 'm2', 'km', 'flat');--> statement-breakpoint
CREATE TABLE "contract" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"customer_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"status" "contract_status" DEFAULT 'draft' NOT NULL,
	"package_name" text NOT NULL,
	"visits_per_month" integer NOT NULL,
	"included_services" text[] NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"notice_period_days" integer DEFAULT 30 NOT NULL,
	"limit_without_approval_cents" integer DEFAULT 5000 NOT NULL,
	"emergency_limit_cents" integer DEFAULT 15000 NOT NULL,
	"response_deadline_hours" integer DEFAULT 48 NOT NULL,
	"scope_of_authority" text,
	"notes" text,
	"activated_at" timestamp with time zone,
	"activated_by" uuid,
	CONSTRAINT "contract_limit_without_approval_range" CHECK ("contract"."limit_without_approval_cents" between 0 and 10000000),
	CONSTRAINT "contract_emergency_limit_range" CHECK ("contract"."emergency_limit_cents" between 0 and 10000000),
	CONSTRAINT "contract_price_range" CHECK ("contract"."price_cents" between 0 and 10000000),
	CONSTRAINT "contract_response_deadline_range" CHECK ("contract"."response_deadline_hours" between 1 and 720),
	CONSTRAINT "contract_notice_period_range" CHECK ("contract"."notice_period_days" between 0 and 365),
	CONSTRAINT "contract_end_after_start" CHECK ("contract"."end_date" >= "contract"."start_date")
);
--> statement-breakpoint
ALTER TABLE "contract" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "service_catalog_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"description" text,
	"unit" "service_unit" NOT NULL,
	"requires_approval" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "service_catalog_item_id_tenant_unique" UNIQUE("id","tenant_id")
);
--> statement-breakpoint
ALTER TABLE "service_catalog_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "package" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"description" text,
	"visits_per_month" integer NOT NULL,
	"included_services" text[] DEFAULT '{}' NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" "currency" DEFAULT 'EUR' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "package_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "package_visits_per_month_range" CHECK ("package"."visits_per_month" between 1 and 31),
	CONSTRAINT "package_price_range" CHECK ("package"."price_cents" between 0 and 10000000)
);
--> statement-breakpoint
ALTER TABLE "package" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "service_price" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"item_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" "currency" DEFAULT 'EUR' NOT NULL,
	CONSTRAINT "service_price_range" CHECK ("service_price"."price_cents" between 0 and 10000000)
);
--> statement-breakpoint
ALTER TABLE "service_price" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "area" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "area_id_tenant_unique" UNIQUE("id","tenant_id")
);
--> statement-breakpoint
ALTER TABLE "area" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_id_customer_unique" UNIQUE("id","customer_id");--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_customer_id_tenant_id_customer_id_tenant_id_fk" FOREIGN KEY ("customer_id","tenant_id") REFERENCES "public"."customer"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_property_customer_fk" FOREIGN KEY ("property_id","customer_id") REFERENCES "public"."property"("id","customer_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_package_id_tenant_id_package_id_tenant_id_fk" FOREIGN KEY ("package_id","tenant_id") REFERENCES "public"."package"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_activated_by_profiles_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_catalog_item" ADD CONSTRAINT "service_catalog_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package" ADD CONSTRAINT "package_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_price" ADD CONSTRAINT "service_price_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_price" ADD CONSTRAINT "service_price_item_id_tenant_id_service_catalog_item_id_tenant_id_fk" FOREIGN KEY ("item_id","tenant_id") REFERENCES "public"."service_catalog_item"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_price" ADD CONSTRAINT "service_price_area_id_tenant_id_area_id_tenant_id_fk" FOREIGN KEY ("area_id","tenant_id") REFERENCES "public"."area"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "area" ADD CONSTRAINT "area_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_property_idx" ON "contract" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "contract_customer_idx" ON "contract" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_one_draft_per_property" ON "contract" USING btree ("property_id") WHERE "contract"."status" = 'draft' and "contract"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "service_catalog_item_name_unique" ON "service_catalog_item" USING btree ("tenant_id",lower("name")) WHERE "service_catalog_item"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "package_name_unique" ON "package" USING btree ("tenant_id",lower("name")) WHERE "package"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "service_price_item_area_unique" ON "service_price" USING btree ("item_id","area_id") WHERE "service_price"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "area_name_unique" ON "area" USING btree ("tenant_id",lower("name")) WHERE "area"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_area_id_tenant_id_area_id_tenant_id_fk" FOREIGN KEY ("area_id","tenant_id") REFERENCES "public"."area"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "contract_select" ON "contract" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and status <> 'draft' and app.is_customer_owner(customer_id))));--> statement-breakpoint
CREATE POLICY "contract_insert" ON "contract" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "contract_update" ON "contract" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "service_catalog_item_select" ON "service_catalog_item" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "service_catalog_item_insert" ON "service_catalog_item" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "service_catalog_item_update" ON "service_catalog_item" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() = 'admin') WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "package_select" ON "package" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "package_insert" ON "package" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "package_update" ON "package" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() = 'admin') WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "service_price_select" ON "service_price" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "service_price_insert" ON "service_price" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "service_price_update" ON "service_price" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() = 'admin') WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "area_select" ON "area" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "area_insert" ON "area" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "area_update" ON "area" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() = 'admin') WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint

-- 1. Privileges, the same under every Supabase default (see 0005): start from nothing. Rows are
--    soft deleted; only the service role may remove rows (test and import cleanup).
REVOKE ALL ON TABLE public.area, public.package, public.contract, public.service_catalog_item, public.service_price FROM anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.area, public.package, public.contract, public.service_catalog_item, public.service_price TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.area, public.package, public.contract, public.service_catalog_item, public.service_price TO service_role;
--> statement-breakpoint

-- 2. updated_at, keys that never change, and soft delete for admins only (functions of 0002,
--    0006 and 0009).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.area FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.package FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.contract FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.service_catalog_item FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.service_price FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.area FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.package FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.contract FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.service_catalog_item FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.service_price FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.contract FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('customer_id', 'property_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.service_price FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('item_id', 'area_id');
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.area FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.package FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.contract FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.service_catalog_item FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.service_price FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint

-- 3. Contract rules (decided 2026-12-07). Runs as the caller (not SECURITY DEFINER), so
--    current_user tells logged-in users from the service role and the table owner.
--    - A contract copies name, visits, services and currency of its package (and its price,
--      unless an admin sets another); the package must be active and not deleted.
--    - Dispatchers prepare drafts at the package price; only admins activate or set prices.
--    - The terms of an active contract never change, for any role; admins may still change
--      limits, deadline, authority, notice period, notes and the end date.
--    - An ended contract (status ended, or its end date has passed) is locked for every role.
--    - Active contracts of one property may not overlap; only drafts may be deleted.
CREATE FUNCTION app.contract_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_user boolean := current_user = 'authenticated';
  is_admin boolean := app.staff_role() = 'admin';
  today date := (now() AT TIME ZONE 'Europe/Sarajevo')::date;
  package_changed boolean;
  pkg record;
BEGIN
  -- Logged-in users other than office staff are refused by the policies; let them report it.
  IF is_user AND app.staff_role() IS DISTINCT FROM 'admin' AND app.staff_role() IS DISTINCT FROM 'dispatcher' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF app.contract_effective_status(OLD.status::text, OLD.end_date) = 'ended' THEN
      RAISE EXCEPTION 'An ended contract cannot be changed' USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'active' AND (
         NEW.status = 'draft'
      OR NEW.package_id IS DISTINCT FROM OLD.package_id
      OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
      OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.start_date IS DISTINCT FROM OLD.start_date
      OR NEW.package_name IS DISTINCT FROM OLD.package_name
      OR NEW.visits_per_month IS DISTINCT FROM OLD.visits_per_month
      OR NEW.included_services IS DISTINCT FROM OLD.included_services) THEN
      RAISE EXCEPTION 'The terms of an active contract cannot be changed' USING ERRCODE = '42501';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Only a draft contract can be deleted' USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'active' AND is_user AND NOT is_admin THEN
      RAISE EXCEPTION 'Only an admin can change an active contract' USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'ended' THEN
      RAISE EXCEPTION 'A draft contract cannot be ended' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.status <> 'draft' AND (TG_OP = 'INSERT' OR OLD.status = 'draft')
     AND is_user AND NOT is_admin THEN
    RAISE EXCEPTION 'Only an admin can activate a contract' USING ERRCODE = '42501';
  END IF;

  -- The package's terms are copied in, whatever was sent.
  package_changed := TG_OP = 'INSERT' OR NEW.package_id IS DISTINCT FROM OLD.package_id;
  IF package_changed THEN
    SELECT p.name, p.visits_per_month, p.included_services, p.price_cents, p.currency
      INTO pkg
      FROM public.package p
     WHERE p.id = NEW.package_id AND p.tenant_id = NEW.tenant_id
       AND p.active AND p.deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The package is not available' USING ERRCODE = '23503';
    END IF;
    NEW.package_name := pkg.name;
    NEW.visits_per_month := pkg.visits_per_month;
    NEW.included_services := pkg.included_services;
    NEW.currency := pkg.currency;
    IF TG_OP = 'INSERT' THEN
      IF NEW.price_cents IS NULL THEN
        NEW.price_cents := pkg.price_cents;
      END IF;
    ELSIF NEW.price_cents IS NOT DISTINCT FROM OLD.price_cents THEN
      -- A new package on a draft brings its price, unless a price was set in the same change.
      NEW.price_cents := pkg.price_cents;
    END IF;
  ELSE
    NEW.package_name := OLD.package_name;
    NEW.visits_per_month := OLD.visits_per_month;
    NEW.included_services := OLD.included_services;
    NEW.currency := OLD.currency;
  END IF;

  IF is_user AND NOT is_admin AND (
       (package_changed AND NEW.price_cents IS DISTINCT FROM pkg.price_cents)
    OR (NOT package_changed AND NEW.price_cents IS DISTINCT FROM OLD.price_cents)) THEN
    RAISE EXCEPTION 'Only an admin can set a contract price' USING ERRCODE = '42501';
  END IF;

  -- Activation records when and by whom; nobody writes these columns directly.
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
    NEW.activated_at := now();
    NEW.activated_by := auth.uid();
  ELSIF TG_OP = 'INSERT' THEN
    NEW.activated_at := NULL;
    NEW.activated_by := NULL;
  ELSE
    NEW.activated_at := OLD.activated_at;
    NEW.activated_by := OLD.activated_by;
  END IF;

  -- The end date is the last day: in the past, the contract has ended.
  IF NEW.status = 'active' AND NEW.end_date < today THEN
    NEW.status := 'ended';
  END IF;

  IF NEW.status = 'active' AND NEW.deleted_at IS NULL AND (TG_OP = 'INSERT'
     OR OLD.status <> 'active' OR NEW.end_date IS DISTINCT FROM OLD.end_date) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('contract:' || NEW.property_id::text, 0));
    IF EXISTS (
      SELECT 1 FROM public.contract c
       WHERE c.property_id = NEW.property_id AND c.id <> NEW.id
         AND c.status = 'active' AND c.deleted_at IS NULL
         AND daterange(c.start_date, c.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')
    ) THEN
      RAISE EXCEPTION 'The contract overlaps another active contract of this property' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contract_rules() FROM public;
--> statement-breakpoint
CREATE TRIGGER contract_rules BEFORE INSERT OR UPDATE ON public.contract FOR EACH ROW EXECUTE FUNCTION app.contract_rules();
--> statement-breakpoint

-- 4. Audit (rule 7) of the listed columns: all of them on insert, the changed ones on update.
CREATE FUNCTION app.audit_columns() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  col text;
  old_row jsonb;
  new_row jsonb := to_jsonb(NEW);
  old_values jsonb := '{}'::jsonb;
  new_values jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOREACH col IN ARRAY TG_ARGV LOOP
      new_values := new_values || jsonb_build_object(col, new_row -> col);
    END LOOP;
    PERFORM app.write_audit(NEW.tenant_id, TG_TABLE_NAME, NEW.id, 'insert', NULL, new_values);
    RETURN NULL;
  END IF;
  old_row := to_jsonb(OLD);
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF (old_row -> col) IS DISTINCT FROM (new_row -> col) THEN
      old_values := old_values || jsonb_build_object(col, old_row -> col);
      new_values := new_values || jsonb_build_object(col, new_row -> col);
    END IF;
  END LOOP;
  IF old_values <> '{}'::jsonb THEN
    PERFORM app.write_audit(NEW.tenant_id, TG_TABLE_NAME, NEW.id, 'update', old_values, new_values);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_columns() FROM public;
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.package FOR EACH ROW EXECUTE FUNCTION app.audit_columns('price_cents', 'currency', 'active', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.contract FOR EACH ROW EXECUTE FUNCTION app.audit_columns('status', 'package_id', 'price_cents', 'currency', 'start_date', 'end_date', 'notice_period_days', 'limit_without_approval_cents', 'emergency_limit_cents', 'response_deadline_hours', 'scope_of_authority', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.service_catalog_item FOR EACH ROW EXECUTE FUNCTION app.audit_columns('requires_approval', 'active', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.service_price FOR EACH ROW EXECUTE FUNCTION app.audit_columns('price_cents', 'currency', 'deleted_at');
