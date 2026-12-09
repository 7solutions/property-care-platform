CREATE TYPE "public"."approval_channel" AS ENUM('app', 'phone', 'auto', 'emergency', 'written');--> statement-breakpoint
CREATE TYPE "public"."approval_decision" AS ENUM('approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."quote_line_kind" AS ENUM('material', 'labour', 'call_out', 'subcontractor', 'other');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft', 'sent', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."written_source" AS ENUM('email', 'whatsapp', 'sms');--> statement-breakpoint
CREATE TABLE "approval" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"quote_id" uuid NOT NULL,
	"decision" "approval_decision" NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"channel" "approval_channel" NOT NULL,
	"member_id" uuid,
	"entered_by" uuid NOT NULL,
	"device" text,
	"reason" text,
	"written_source" "written_source",
	"message_at" timestamp with time zone,
	CONSTRAINT "approval_id_quote_unique" UNIQUE("id","quote_id"),
	CONSTRAINT "approval_amount_range" CHECK ("approval"."amount_cents" between 0 and 1000000000),
	CONSTRAINT "approval_member_channel" CHECK (("approval"."member_id" is not null) = ("approval"."channel" in ('app', 'phone', 'written'))),
	CONSTRAINT "approval_written_fields" CHECK (("approval"."channel" = 'written') = ("approval"."written_source" is not null and "approval"."message_at" is not null)),
	CONSTRAINT "approval_reason_required" CHECK (not ("approval"."channel" = 'emergency' or ("approval"."decision" = 'rejected' and "approval"."channel" <> 'app')) or length(trim(coalesce("approval"."reason", ''))) > 0),
	CONSTRAINT "approval_auto_emergency_approve" CHECK ("approval"."channel" not in ('auto', 'emergency') or "approval"."decision" = 'approved'),
	CONSTRAINT "approval_device_channel" CHECK ("approval"."device" is null or "approval"."channel" = 'app'),
	CONSTRAINT "approval_reason_length" CHECK (length("approval"."reason") <= 500),
	CONSTRAINT "approval_device_length" CHECK (length("approval"."device") <= 200)
);
--> statement-breakpoint
ALTER TABLE "approval" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "approval_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"quote_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"approval_id" uuid,
	"storage_path" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"uploaded_by" uuid NOT NULL,
	CONSTRAINT "approval_evidence_storage_path_unique" UNIQUE("storage_path"),
	CONSTRAINT "approval_evidence_content_type" CHECK ("approval_evidence"."content_type" in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
	CONSTRAINT "approval_evidence_size" CHECK ("approval_evidence"."size_bytes" between 1 and 10485760)
);
--> statement-breakpoint
ALTER TABLE "approval_evidence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "quote" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"work_order_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"status" "quote_status" DEFAULT 'draft' NOT NULL,
	"currency" "currency" NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"description" text,
	"proposed_date" date,
	"replaces_quote_id" uuid,
	"created_by" uuid NOT NULL,
	"contract_id" uuid,
	"limit_without_approval_cents" integer,
	"emergency_limit_cents" integer,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"deadline_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"withdraw_reason" text,
	CONSTRAINT "quote_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "quote_id_property_unique" UNIQUE("id","property_id"),
	CONSTRAINT "quote_id_work_order_unique" UNIQUE("id","work_order_id"),
	CONSTRAINT "quote_total_range" CHECK ("quote"."total_cents" between 0 and 1000000000),
	CONSTRAINT "quote_description_length" CHECK (length("quote"."description") <= 2000),
	CONSTRAINT "quote_withdraw_reason_length" CHECK (length("quote"."withdraw_reason") <= 500),
	CONSTRAINT "quote_sent_fields" CHECK ("quote"."status" not in ('sent', 'approved', 'rejected') or ("quote"."sent_at" is not null and "quote"."sent_by" is not null and "quote"."deadline_at" is not null and "quote"."limit_without_approval_cents" is not null and "quote"."emergency_limit_cents" is not null)),
	CONSTRAINT "quote_withdrawn_fields" CHECK (("quote"."status" = 'withdrawn') = ("quote"."withdrawn_at" is not null)),
	CONSTRAINT "quote_not_replacing_itself" CHECK ("quote"."replaces_quote_id" <> "quote"."id")
);
--> statement-breakpoint
ALTER TABLE "quote" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "quote_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"quote_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" "quote_line_kind" NOT NULL,
	"catalog_item_id" uuid,
	"description" text NOT NULL,
	"unit" "service_unit" NOT NULL,
	"quantity_milli" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"line_total_cents" integer GENERATED ALWAYS AS (app.round_money(quantity_milli::numeric * unit_price_cents / 1000)) STORED NOT NULL,
	"original_unit_price_cents" integer,
	"original_currency" "currency",
	"cost_price_cents" integer,
	"requires_approval" boolean DEFAULT false NOT NULL,
	CONSTRAINT "quote_line_quantity_range" CHECK ("quote_line"."quantity_milli" between 1 and 100000000),
	CONSTRAINT "quote_line_unit_price_range" CHECK ("quote_line"."unit_price_cents" between 0 and 10000000),
	CONSTRAINT "quote_line_total_range" CHECK ("quote_line"."line_total_cents" <= 10000000),
	CONSTRAINT "quote_line_cost_price_range" CHECK ("quote_line"."cost_price_cents" between 0 and 10000000),
	CONSTRAINT "quote_line_original_price" CHECK (("quote_line"."original_unit_price_cents" is null) = ("quote_line"."original_currency" is null)),
	CONSTRAINT "quote_line_description_length" CHECK (length("quote_line"."description") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "quote_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "actual_cost_cents" integer;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_quote_id_tenant_id_quote_id_tenant_id_fk" FOREIGN KEY ("quote_id","tenant_id") REFERENCES "public"."quote"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_member_id_customer_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."customer_member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_entered_by_profiles_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_evidence" ADD CONSTRAINT "approval_evidence_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_evidence" ADD CONSTRAINT "approval_evidence_quote_id_tenant_id_quote_id_tenant_id_fk" FOREIGN KEY ("quote_id","tenant_id") REFERENCES "public"."quote"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_evidence" ADD CONSTRAINT "approval_evidence_quote_property_fk" FOREIGN KEY ("quote_id","property_id") REFERENCES "public"."quote"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_evidence" ADD CONSTRAINT "approval_evidence_approval_fk" FOREIGN KEY ("approval_id","quote_id") REFERENCES "public"."approval"("id","quote_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_evidence" ADD CONSTRAINT "approval_evidence_uploaded_by_fk" FOREIGN KEY ("uploaded_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_property_id_tenant_id_property_id_tenant_id_fk" FOREIGN KEY ("property_id","tenant_id") REFERENCES "public"."property"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_work_order_fk" FOREIGN KEY ("work_order_id","property_id") REFERENCES "public"."work_order"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_contract_fk" FOREIGN KEY ("contract_id","property_id") REFERENCES "public"."contract"("id","property_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_replaces_fk" FOREIGN KEY ("replaces_quote_id","work_order_id") REFERENCES "public"."quote"("id","work_order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_created_by_fk" FOREIGN KEY ("created_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_sent_by_fk" FOREIGN KEY ("sent_by","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_quote_id_tenant_id_quote_id_tenant_id_fk" FOREIGN KEY ("quote_id","tenant_id") REFERENCES "public"."quote"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_catalog_item_id_tenant_id_service_catalog_item_id_tenant_id_fk" FOREIGN KEY ("catalog_item_id","tenant_id") REFERENCES "public"."service_catalog_item"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_one_per_quote" ON "approval" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "approval_evidence_quote_idx" ON "approval_evidence" USING btree ("quote_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quote_one_open_per_work_order" ON "quote" USING btree ("work_order_id") WHERE "quote"."status" in ('draft', 'sent') and "quote"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "quote_status_deadline_idx" ON "quote" USING btree ("tenant_id","status","deadline_at");--> statement-breakpoint
CREATE INDEX "quote_line_quote_idx" ON "quote_line" USING btree ("quote_id");--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_actual_cost_range" CHECK ("work_order"."actual_cost_cents" between 0 and 10000000);--> statement-breakpoint
CREATE POLICY "approval_select" ON "approval" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "approval_evidence_select" ON "approval_evidence" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "quote_select" ON "quote" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "quote_line_select" ON "quote_line" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));--> statement-breakpoint

-- Quotes and approvals (docs/fsd.md §4.2, §8; decided 2026-12-09), part 2. The money helpers
-- are in migration 0024.

-- 1. Privileges, the same under every Supabase default (see 0005). Office staff read the tables
--    under their policies; nobody writes them directly: every change goes through the quote
--    functions below. The service role reads only (server code signs evidence downloads).
REVOKE ALL ON TABLE public.quote, public.quote_line, public.approval, public.approval_evidence FROM anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.quote, public.quote_line, public.approval, public.approval_evidence TO authenticated, service_role;
--> statement-breakpoint

-- 2. updated_at, keys and columns that never change.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.quote FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.quote_line FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.approval_evidence FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.quote FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.quote_line FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_key_change BEFORE UPDATE ON public.approval_evidence FOR EACH ROW EXECUTE FUNCTION app.prevent_key_change();
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.quote FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('work_order_id', 'property_id', 'replaces_quote_id', 'created_by');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.quote_line FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('quote_id', 'catalog_item_id');
--> statement-breakpoint
CREATE TRIGGER prevent_column_change BEFORE UPDATE ON public.approval_evidence FOR EACH ROW EXECUTE FUNCTION app.prevent_column_change('quote_id', 'property_id', 'storage_path', 'content_type', 'size_bytes', 'uploaded_by');
--> statement-breakpoint

-- 3. Locks. They apply to everyone, the quote functions and the table owner included: a sent
--    quote's lines, total, currency, limits and deadline never change; its status moves only
--    draft → sent → approved | rejected, draft → approved (automatic), draft | sent → withdrawn.
CREATE FUNCTION app.quote_line_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  quote_status public.quote_status;
BEGIN
  SELECT q.status INTO quote_status FROM public.quote q
   WHERE q.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.quote_id ELSE NEW.quote_id END;
  IF quote_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'The quote is locked: only a draft quote can be changed' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER quote_line_rules BEFORE INSERT OR UPDATE OR DELETE ON public.quote_line FOR EACH ROW EXECUTE FUNCTION app.quote_line_rules();
--> statement-breakpoint
-- The total is the sum of the (rounded) line totals of the lines not removed.
CREATE FUNCTION app.quote_total_from_lines() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  target uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.quote_id ELSE NEW.quote_id END;
BEGIN
  UPDATE public.quote q
     SET total_cents = coalesce((
           SELECT sum(l.line_total_cents) FROM public.quote_line l
            WHERE l.quote_id = target AND l.deleted_at IS NULL), 0)
   WHERE q.id = target;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER quote_total_from_lines AFTER INSERT OR UPDATE OR DELETE ON public.quote_line FOR EACH ROW EXECUTE FUNCTION app.quote_total_from_lines();
--> statement-breakpoint
CREATE FUNCTION app.quote_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.currency, NEW.total_cents, NEW.description, NEW.proposed_date, NEW.contract_id,
       NEW.limit_without_approval_cents, NEW.emergency_limit_cents, NEW.sent_at, NEW.sent_by, NEW.deadline_at
     ) IS DISTINCT FROM (
       OLD.currency, OLD.total_cents, OLD.description, OLD.proposed_date, OLD.contract_id,
       OLD.limit_without_approval_cents, OLD.emergency_limit_cents, OLD.sent_at, OLD.sent_by, OLD.deadline_at
     ) THEN
    RAISE EXCEPTION 'The quote is locked once sent' USING ERRCODE = '55000';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('sent', 'approved', 'withdrawn'))
    OR (OLD.status = 'sent' AND NEW.status IN ('approved', 'rejected', 'withdrawn'))
  ) THEN
    RAISE EXCEPTION 'This quote status change is not allowed' USING ERRCODE = '55000';
  END IF;
  IF OLD.status IN ('approved', 'rejected', 'withdrawn')
     AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'The quote is locked once decided or withdrawn' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER quote_rules BEFORE UPDATE ON public.quote FOR EACH ROW EXECUTE FUNCTION app.quote_rules();
--> statement-breakpoint
-- Approvals are append-only (rule 7), for every role.
CREATE FUNCTION app.approval_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Approvals are append-only' USING ERRCODE = '42501';
END
$$;
--> statement-breakpoint
CREATE TRIGGER approval_append_only BEFORE UPDATE OR DELETE ON public.approval FOR EACH ROW EXECUTE FUNCTION app.approval_append_only();
--> statement-breakpoint
-- Evidence linked to a decision never changes; unlinked evidence may only be removed (soft).
CREATE FUNCTION app.approval_evidence_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Evidence linked to a decision cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF NEW.approval_id IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Removed evidence cannot be linked' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER approval_evidence_rules BEFORE UPDATE OR DELETE ON public.approval_evidence FOR EACH ROW EXECUTE FUNCTION app.approval_evidence_rules();
--> statement-breakpoint

-- 4. Work orders. Logged-in users still set only draft, scheduled and cancelled (awaiting
--    approval and rejected come from the quote steps); the actual cost is set only through
--    public.set_work_order_actual_cost. Otherwise unchanged from migration 0016.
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
      IF NEW.actual_cost_cents IS NOT NULL THEN
        RAISE EXCEPTION 'The actual cost is set through the quote steps' USING ERRCODE = '42501';
      END IF;
    ELSIF (NEW.performed_by, NEW.entered_by, NEW.entered_via, NEW.owner_note, NEW.published_at,
           NEW.published_by, NEW.reopen_reason, NEW.started_at, NEW.finished_at,
           NEW.time_spent_minutes, NEW.start_latitude, NEW.start_longitude)
          IS DISTINCT FROM
          (OLD.performed_by, OLD.entered_by, OLD.entered_via, OLD.owner_note, OLD.published_at,
           OLD.published_by, OLD.reopen_reason, OLD.started_at, OLD.finished_at,
           OLD.time_spent_minutes, OLD.start_latitude, OLD.start_longitude) THEN
      RAISE EXCEPTION 'Report fields are set through the report steps' USING ERRCODE = '42501';
    ELSIF NEW.actual_cost_cents IS DISTINCT FROM OLD.actual_cost_cents THEN
      RAISE EXCEPTION 'The actual cost is set through the quote steps' USING ERRCODE = '42501';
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

-- 5. Helpers of the quote steps (internal; nobody calls them directly).
-- The contract in force for a quote: the work order's contract if it is active and has
-- started, else the property's active contract that has started; none means limits 0.
CREATE FUNCTION app.quote_contract(p_property uuid, p_contract uuid) RETURNS public.contract
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.* FROM public.contract c
   WHERE c.property_id = p_property AND c.deleted_at IS NULL
     AND app.contract_effective_status(c.status::text, c.end_date) = 'active'
     AND c.start_date <= (now() AT TIME ZONE 'Europe/Sarajevo')::date
   ORDER BY (c.id = p_contract) DESC, c.start_date DESC
   LIMIT 1
$$;
--> statement-breakpoint
-- The latest approved quote of a work order: approved and not replaced by an approved quote
-- (a new quote must always replace the latest approved one, so the chain is linear).
CREATE FUNCTION app.latest_approved_quote(p_work_order uuid) RETURNS public.quote
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT q.* FROM public.quote q
   WHERE q.work_order_id = p_work_order AND q.status = 'approved' AND q.deleted_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.quote r
        WHERE r.replaces_quote_id = q.id AND r.status = 'approved' AND r.deleted_at IS NULL)
   LIMIT 1
$$;
--> statement-breakpoint
CREATE FUNCTION app.work_order_reapproval_pending(p_work_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT app.reapproval_needed(w.actual_cost_cents, q.total_cents, a.channel::text, q.limit_without_approval_cents)
      FROM public.work_order w
      CROSS JOIN LATERAL app.latest_approved_quote(w.id) q
      JOIN public.approval a ON a.quote_id = q.id
     WHERE w.id = p_work_order), false)
$$;
--> statement-breakpoint
-- A quote of the caller's tenant for office staff (aal2), locked for the step.
CREATE FUNCTION app.office_quote(p_id uuid) RETURNS public.quote
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote;
BEGIN
  SELECT * INTO q FROM public.quote
   WHERE id = p_id AND tenant_id = app.tenant_id() AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Quote not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN q;
END
$$;
--> statement-breakpoint
-- Record a decision and move the work order: an approval returns a waiting (or rejected) order
-- to its plan, a rejection rejects a waiting order. Orders already under way keep their status.
CREATE FUNCTION app.apply_quote_decision(
  q public.quote, p_decision public.approval_decision, p_channel public.approval_channel,
  p_member uuid, p_reason text, p_device text, p_source public.written_source, p_message_at timestamptz
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  new_approval uuid;
  order_status public.work_order_status;
BEGIN
  INSERT INTO public.approval (tenant_id, quote_id, decision, amount_cents, currency, channel, member_id,
                               entered_by, device, reason, written_source, message_at)
  VALUES (q.tenant_id, q.id, p_decision, q.total_cents, q.currency, p_channel, p_member,
          auth.uid(), p_device, p_reason, p_source, p_message_at)
  RETURNING id INTO new_approval;
  UPDATE public.quote SET status = p_decision::text::public.quote_status WHERE id = q.id;
  SELECT w.status INTO order_status FROM public.work_order w WHERE w.id = q.work_order_id FOR UPDATE;
  IF p_decision = 'approved' AND order_status IN ('awaiting_approval', 'rejected') THEN
    UPDATE public.work_order SET status = 'draft' WHERE id = q.work_order_id;
  ELSIF p_decision = 'rejected' AND order_status = 'awaiting_approval' THEN
    UPDATE public.work_order SET status = 'rejected' WHERE id = q.work_order_id;
  END IF;
  RETURN new_approval;
END
$$;
--> statement-breakpoint

-- 6. Work order triggers: cancelling an order withdraws its open quote; a completed order whose
--    actual cost needs re-approval cannot be reviewed or invoiced until a replacement quote is
--    approved or the actual cost is corrected.
CREATE FUNCTION app.withdraw_quotes_of_cancelled_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.quote
     SET status = 'withdrawn', withdrawn_at = now(), withdraw_reason = 'Work order cancelled'
   WHERE work_order_id = NEW.id AND status IN ('draft', 'sent') AND deleted_at IS NULL;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER withdraw_quotes_of_cancelled_order AFTER UPDATE OF status ON public.work_order FOR EACH ROW
  WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION app.withdraw_quotes_of_cancelled_order();
--> statement-breakpoint
CREATE FUNCTION app.work_order_reapproval_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF app.work_order_reapproval_pending(NEW.id) THEN
    RAISE EXCEPTION 'The actual cost needs re-approval by the owner first' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER work_order_reapproval_guard BEFORE UPDATE OF status ON public.work_order FOR EACH ROW
  WHEN (NEW.status IN ('reviewed', 'invoiced') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION app.work_order_reapproval_guard();
--> statement-breakpoint

-- 7. Audit (rule 7): quote status, amounts and limits; line amounts; every decision; evidence
--    links; the work order's actual cost.
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.quote FOR EACH ROW EXECUTE FUNCTION app.audit_columns('status', 'currency', 'total_cents', 'replaces_quote_id', 'contract_id', 'limit_without_approval_cents', 'emergency_limit_cents', 'sent_at', 'deadline_at', 'withdraw_reason', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.quote_line FOR EACH ROW EXECUTE FUNCTION app.audit_columns('quote_id', 'description', 'quantity_milli', 'unit_price_cents', 'line_total_cents', 'cost_price_cents', 'requires_approval', 'deleted_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT ON public.approval FOR EACH ROW EXECUTE FUNCTION app.audit_columns('quote_id', 'decision', 'amount_cents', 'currency', 'channel', 'member_id', 'entered_by', 'device', 'reason', 'written_source', 'message_at', 'decided_at');
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.approval_evidence FOR EACH ROW EXECUTE FUNCTION app.audit_columns('quote_id', 'approval_id', 'storage_path', 'deleted_at');
--> statement-breakpoint
DROP TRIGGER audit_columns ON public.work_order;
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.audit_columns('status', 'technician_id', 'window_from', 'window_to', 'cancel_reason', 'performed_by', 'owner_note', 'published_at', 'reopen_reason', 'actual_cost_cents', 'deleted_at');
--> statement-breakpoint

-- 8. The office's quote steps. SECURITY DEFINER; each checks the caller through
--    app.office_quote or the work order lookup: office staff (aal2) of the tenant. Everyone else
--    gets "not found".
CREATE FUNCTION public.create_quote(
  p_work_order uuid, p_description text DEFAULT NULL, p_proposed_date date DEFAULT NULL,
  p_replaces uuid DEFAULT NULL, p_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  w public.work_order;
  latest public.quote;
  c public.contract;
  v_id uuid := coalesce(p_id, gen_random_uuid());
BEGIN
  SELECT * INTO w FROM public.work_order
   WHERE id = p_work_order AND tenant_id = app.tenant_id() AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  -- The same request again (the client's id): return the quote it created.
  IF p_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.quote q WHERE q.id = p_id AND q.work_order_id = w.id) THEN
    RETURN p_id;
  END IF;
  IF w.status IN ('cancelled', 'reviewed', 'invoiced') THEN
    RAISE EXCEPTION 'Quotes cannot be added to this work order' USING ERRCODE = '55000';
  END IF;
  latest := app.latest_approved_quote(w.id);
  IF latest.id IS DISTINCT FROM p_replaces THEN
    RAISE EXCEPTION 'A new quote must replace the latest approved quote of the work order, if there is one' USING ERRCODE = '22023';
  END IF;
  IF length(p_description) > 2000 THEN
    RAISE EXCEPTION 'The description is too long' USING ERRCODE = '22023';
  END IF;
  c := app.quote_contract(w.property_id, w.contract_id);
  BEGIN
    INSERT INTO public.quote (id, tenant_id, work_order_id, property_id, currency, description, proposed_date,
                              replaces_quote_id, created_by)
    VALUES (v_id, w.tenant_id, w.id, w.property_id, coalesce(c.currency, 'EUR'),
            nullif(trim(p_description), ''), p_proposed_date, p_replaces, auth.uid());
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'The work order already has an open quote' USING ERRCODE = '23505';
  END;
  RETURN v_id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.update_quote(p_id uuid, p_description text, p_proposed_date date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote := app.office_quote(p_id);
BEGIN
  IF q.status <> 'draft' THEN
    RAISE EXCEPTION 'The quote is locked: only a draft quote can be changed' USING ERRCODE = '55000';
  END IF;
  IF length(p_description) > 2000 THEN
    RAISE EXCEPTION 'The description is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.quote SET description = nullif(trim(p_description), ''), proposed_date = p_proposed_date WHERE id = q.id;
  RETURN 'draft';
END
$$;
--> statement-breakpoint
-- A line, added or changed by its id (repeatable). Price-list lines take name, unit and the price
-- for the property's area from the list, converted at the fixed rate when the list's currency
-- differs from the quote's (the original kept, so the line shows as converted).
CREATE FUNCTION public.save_quote_line(p_quote uuid, p_line jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote := app.office_quote(p_quote);
  v_id uuid := coalesce(nullif(p_line ->> 'id', '')::uuid, gen_random_uuid());
  v_item uuid := nullif(p_line ->> 'catalogItemId', '')::uuid;
  v_kind public.quote_line_kind := nullif(p_line ->> 'kind', '')::public.quote_line_kind;
  v_description text := nullif(trim(p_line ->> 'description'), '');
  v_unit public.service_unit := nullif(p_line ->> 'unit', '')::public.service_unit;
  v_quantity integer := (p_line ->> 'quantityMilli')::integer;
  v_price integer := (p_line ->> 'unitPriceCents')::integer;
  v_cost integer := (p_line ->> 'costPriceCents')::integer;
  v_flag boolean := coalesce((p_line ->> 'requiresApproval')::boolean, false);
  v_original_price integer;
  v_original_currency public.currency;
  existing public.quote_line;
  item record;
BEGIN
  IF q.status <> 'draft' THEN
    RAISE EXCEPTION 'The quote is locked: only a draft quote can be changed' USING ERRCODE = '55000';
  END IF;
  IF v_kind IS NULL OR v_quantity IS NULL THEN
    RAISE EXCEPTION 'Kind and quantity are required' USING ERRCODE = '22023';
  END IF;
  IF v_item IS NOT NULL THEN
    IF v_price IS NOT NULL THEN
      RAISE EXCEPTION 'A price-list line takes its price from the price list' USING ERRCODE = '22023';
    END IF;
    SELECT i.name, i.unit, i.requires_approval, sp.price_cents, sp.currency INTO item
      FROM public.service_catalog_item i
      JOIN public.property p ON p.id = q.property_id
      JOIN public.service_price sp ON sp.item_id = i.id AND sp.area_id = p.area_id AND sp.deleted_at IS NULL
     WHERE i.id = v_item AND i.tenant_id = q.tenant_id AND i.active AND i.deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This service is not offered in the property''s area' USING ERRCODE = '22023';
    END IF;
    v_description := coalesce(v_description, item.name);
    v_unit := item.unit;
    v_flag := v_flag OR item.requires_approval;
    IF item.currency = q.currency THEN
      v_price := item.price_cents;
    ELSE
      v_price := app.convert_cents(item.price_cents, item.currency, q.currency);
      v_original_price := item.price_cents;
      v_original_currency := item.currency;
    END IF;
  ELSIF v_description IS NULL OR v_unit IS NULL OR v_price IS NULL THEN
    RAISE EXCEPTION 'A free line needs a description, a unit and a price' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO existing FROM public.quote_line WHERE id = v_id;
  IF FOUND THEN
    IF existing.quote_id <> q.id OR existing.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Quote line not found' USING ERRCODE = 'P0002';
    END IF;
    IF existing.catalog_item_id IS DISTINCT FROM v_item THEN
      RAISE EXCEPTION 'A line cannot switch between price list and free; remove it and add a new one' USING ERRCODE = '22023';
    END IF;
    UPDATE public.quote_line
       SET kind = v_kind, description = v_description, unit = v_unit,
           quantity_milli = v_quantity, unit_price_cents = v_price,
           original_unit_price_cents = v_original_price, original_currency = v_original_currency,
           cost_price_cents = v_cost, requires_approval = v_flag
     WHERE id = v_id;
  ELSE
    IF (SELECT count(*) FROM public.quote_line l WHERE l.quote_id = q.id AND l.deleted_at IS NULL) >= 100 THEN
      RAISE EXCEPTION 'A quote has at most 100 lines' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.quote_line (id, tenant_id, quote_id, position, kind, catalog_item_id, description, unit,
                                   quantity_milli, unit_price_cents, original_unit_price_cents, original_currency,
                                   cost_price_cents, requires_approval)
    VALUES (v_id, q.tenant_id, q.id,
            coalesce((SELECT max(l.position) FROM public.quote_line l WHERE l.quote_id = q.id), 0) + 1,
            v_kind, v_item, v_description, v_unit, v_quantity, v_price, v_original_price, v_original_currency,
            v_cost, v_flag);
  END IF;
  RETURN v_id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.remove_quote_line(p_line uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target uuid;
  q public.quote;
BEGIN
  SELECT l.quote_id INTO target FROM public.quote_line l
   WHERE l.id = p_line AND l.tenant_id = app.tenant_id();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote line not found' USING ERRCODE = 'P0002';
  END IF;
  q := app.office_quote(target);
  IF q.status <> 'draft' THEN
    RAISE EXCEPTION 'The quote is locked: only a draft quote can be changed' USING ERRCODE = '55000';
  END IF;
  UPDATE public.quote_line SET deleted_at = now() WHERE id = p_line AND deleted_at IS NULL;
  RETURN (SELECT total_cents FROM public.quote WHERE id = q.id);
END
$$;
--> statement-breakpoint
-- Send: copy the contract's limits (0 without one, in the quote's currency) and set the
-- deadline; within the limit and without "requires approval" items the quote is approved
-- automatically (never a replacement), otherwise a planned or rejected order waits for approval.
CREATE FUNCTION public.send_quote(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote := app.office_quote(p_id);
  w public.work_order;
  c public.contract;
  v_limit integer;
  v_emergency integer;
  v_requires_approval boolean;
BEGIN
  IF q.status IN ('sent', 'approved', 'rejected') THEN
    RETURN q.status::text;
  END IF;
  IF q.status = 'withdrawn' THEN
    RAISE EXCEPTION 'The quote is no longer open' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quote_line l WHERE l.quote_id = q.id AND l.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'A quote needs at least one line' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO w FROM public.work_order WHERE id = q.work_order_id FOR UPDATE;
  IF w.status IN ('cancelled', 'reviewed', 'invoiced') OR w.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Quotes cannot be sent for this work order' USING ERRCODE = '55000';
  END IF;
  c := app.quote_contract(w.property_id, w.contract_id);
  v_limit := coalesce(app.convert_cents(c.limit_without_approval_cents, c.currency, q.currency), 0);
  v_emergency := coalesce(app.convert_cents(c.emergency_limit_cents, c.currency, q.currency), 0);
  v_requires_approval := EXISTS (
    SELECT 1 FROM public.quote_line l WHERE l.quote_id = q.id AND l.deleted_at IS NULL AND l.requires_approval);
  UPDATE public.quote
     SET status = 'sent', sent_at = now(), sent_by = auth.uid(),
         deadline_at = now() + make_interval(hours => coalesce(c.response_deadline_hours, 48)),
         contract_id = c.id, limit_without_approval_cents = v_limit, emergency_limit_cents = v_emergency
   WHERE id = q.id
   RETURNING * INTO q;
  IF q.replaces_quote_id IS NULL AND NOT v_requires_approval AND q.total_cents <= v_limit THEN
    PERFORM app.apply_quote_decision(q, 'approved', 'auto', NULL, NULL, NULL, NULL, NULL);
    RETURN 'approved';
  END IF;
  IF w.status IN ('draft', 'scheduled', 'rejected') THEN
    UPDATE public.work_order SET status = 'awaiting_approval' WHERE id = w.id;
  END IF;
  RETURN 'sent';
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.withdraw_quote(p_id uuid, p_reason text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote := app.office_quote(p_id);
BEGIN
  IF q.status = 'withdrawn' THEN
    RETURN 'withdrawn';
  END IF;
  IF q.status NOT IN ('draft', 'sent') THEN
    RAISE EXCEPTION 'Only an open quote can be withdrawn' USING ERRCODE = '55000';
  END IF;
  IF length(trim(p_reason)) > 500 THEN
    RAISE EXCEPTION 'The reason is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.quote SET status = 'withdrawn', withdrawn_at = now(), withdraw_reason = nullif(trim(p_reason), '')
   WHERE id = q.id;
  IF q.status = 'sent' THEN
    UPDATE public.work_order SET status = 'draft' WHERE id = q.work_order_id AND status = 'awaiting_approval';
  END IF;
  RETURN 'withdrawn';
END
$$;
--> statement-breakpoint
-- A decision the office records (decided 2026-12-09). phone: the owner or a member with the
-- approval right named, approvals up to the emergency limit; written: the same, plus the source
-- and time of the owner's message and at least one evidence file, no upper limit; emergency: the
-- office alone, approvals only, with a reason, up to the emergency limit. Rejections need a
-- reason. Repeating the same decision returns the status.
CREATE FUNCTION public.record_quote_decision(
  p_id uuid, p_decision public.approval_decision, p_channel public.approval_channel,
  p_member uuid DEFAULT NULL, p_reason text DEFAULT NULL, p_written_source public.written_source DEFAULT NULL,
  p_message_at timestamptz DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote := app.office_quote(p_id);
  v_reason text := nullif(trim(p_reason), '');
  v_member uuid;
  v_approval uuid;
  v_previous public.approval_decision;
BEGIN
  IF q.status IN ('approved', 'rejected') THEN
    SELECT a.decision INTO v_previous FROM public.approval a WHERE a.quote_id = q.id;
    IF v_previous = p_decision THEN
      RETURN q.status::text;
    END IF;
    RAISE EXCEPTION 'The quote is already decided' USING ERRCODE = '55000';
  END IF;
  IF q.status = 'withdrawn' THEN
    RAISE EXCEPTION 'The quote is no longer open' USING ERRCODE = '55000';
  END IF;
  IF q.status <> 'sent' THEN
    RAISE EXCEPTION 'Only a sent quote can be decided' USING ERRCODE = '55000';
  END IF;
  IF p_decision IS NULL OR p_channel IS NULL OR p_channel NOT IN ('phone', 'written', 'emergency') THEN
    RAISE EXCEPTION 'The office records phone, written and emergency decisions only (channel)' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long' USING ERRCODE = '22023';
  END IF;

  IF p_channel = 'emergency' THEN
    IF p_decision <> 'approved' THEN
      RAISE EXCEPTION 'An emergency decision can only be an approval' USING ERRCODE = '22023';
    END IF;
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'A reason is required for an emergency' USING ERRCODE = '22023';
    END IF;
    IF q.total_cents > q.emergency_limit_cents THEN
      RAISE EXCEPTION 'The amount is above the emergency limit' USING ERRCODE = '22023';
    END IF;
    PERFORM app.apply_quote_decision(q, 'approved', 'emergency', NULL, v_reason, NULL, NULL, NULL);
    RETURN 'approved';
  END IF;

  SELECT m.id INTO v_member
    FROM public.customer_member m
    JOIN public.property p ON p.id = q.property_id AND p.customer_id = m.customer_id
   WHERE m.id = p_member AND m.tenant_id = q.tenant_id AND m.deleted_at IS NULL
     AND (m.role = 'owner' OR m.can_approve);
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'The person must be the owner or a member with the approval right' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'rejected' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required for a rejection' USING ERRCODE = '22023';
  END IF;

  IF p_channel = 'phone' THEN
    IF p_decision = 'approved' AND q.total_cents > q.emergency_limit_cents THEN
      RAISE EXCEPTION 'A phone approval is allowed up to the emergency limit' USING ERRCODE = '22023';
    END IF;
    PERFORM app.apply_quote_decision(q, p_decision, 'phone', v_member, v_reason, NULL, NULL, NULL);
    RETURN p_decision::text;
  END IF;

  IF p_written_source IS NULL THEN
    RAISE EXCEPTION 'The source of the written decision is required' USING ERRCODE = '22023';
  END IF;
  IF p_message_at IS NULL OR p_message_at < q.sent_at OR p_message_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'The time of the message must be after the quote was sent and not in the future' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.approval_evidence e
     WHERE e.quote_id = q.id AND e.approval_id IS NULL AND e.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'A written decision needs at least one evidence file' USING ERRCODE = '22023';
  END IF;
  v_approval := app.apply_quote_decision(q, p_decision, 'written', v_member, v_reason, NULL, p_written_source, p_message_at);
  UPDATE public.approval_evidence e SET approval_id = v_approval
   WHERE e.quote_id = q.id AND e.approval_id IS NULL AND e.deleted_at IS NULL;
  RETURN p_decision::text;
END
$$;
--> statement-breakpoint
-- Evidence of a written decision, after the file was uploaded through a signed URL to
-- approval-evidence/{tenant}/{property}/quotes/{quote}/{id}.{ext}. Repeatable by its id.
CREATE FUNCTION public.add_quote_evidence(
  p_quote uuid, p_id uuid, p_path text, p_content_type text, p_size_bytes integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote := app.office_quote(p_quote);
  v_ext text := CASE p_content_type
    WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp'
    WHEN 'application/pdf' THEN 'pdf' END;
BEGIN
  IF EXISTS (SELECT 1 FROM public.approval_evidence e WHERE e.id = p_id AND e.quote_id = q.id AND e.storage_path = p_path) THEN
    RETURN p_id;
  END IF;
  IF q.status <> 'sent' THEN
    RAISE EXCEPTION 'Evidence is added to a sent quote' USING ERRCODE = '55000';
  END IF;
  IF v_ext IS NULL THEN
    RAISE EXCEPTION 'This file type is not accepted' USING ERRCODE = '22023';
  END IF;
  IF p_path IS DISTINCT FROM format('%s/%s/quotes/%s/%s.%s', q.tenant_id, q.property_id, q.id, p_id, v_ext) THEN
    RAISE EXCEPTION 'The storage path does not match the quote' USING ERRCODE = '22023';
  END IF;
  IF p_size_bytes IS NULL OR p_size_bytes NOT BETWEEN 1 AND 10485760 THEN
    RAISE EXCEPTION 'The file is empty or too large' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.approval_evidence (id, tenant_id, quote_id, property_id, storage_path, content_type, size_bytes, uploaded_by)
  VALUES (p_id, q.tenant_id, q.id, q.property_id, p_path, p_content_type, p_size_bytes, auth.uid());
  RETURN p_id;
END
$$;
--> statement-breakpoint
-- Remove evidence not yet linked to a decision; returns the storage path for the file's removal.
CREATE FUNCTION public.remove_quote_evidence(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  e public.approval_evidence;
BEGIN
  SELECT * INTO e FROM public.approval_evidence
   WHERE id = p_id AND tenant_id = app.tenant_id()
   FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Evidence not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Evidence linked to a decision cannot be removed' USING ERRCODE = '42501';
  END IF;
  UPDATE public.approval_evidence SET deleted_at = now() WHERE id = e.id AND deleted_at IS NULL;
  RETURN e.storage_path;
END
$$;
--> statement-breakpoint
-- The actual cost after the work, in the approved quote's currency. Returns whether the owner
-- must approve again (app.reapproval_needed against the latest approved quote).
CREATE FUNCTION public.set_work_order_actual_cost(p_id uuid, p_cents integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  w public.work_order;
BEGIN
  SELECT * INTO w FROM public.work_order
   WHERE id = p_id AND tenant_id = app.tenant_id() AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(app.staff_role() IN ('admin', 'dispatcher'), false) THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';
  END IF;
  IF (app.latest_approved_quote(w.id)).id IS NULL THEN
    RAISE EXCEPTION 'The work order has no approved quote' USING ERRCODE = '55000';
  END IF;
  IF w.status IN ('cancelled', 'invoiced') THEN
    RAISE EXCEPTION 'The actual cost of this work order can no longer be changed' USING ERRCODE = '55000';
  END IF;
  IF p_cents IS NULL OR p_cents NOT BETWEEN 0 AND 10000000 THEN
    RAISE EXCEPTION 'The amount is out of range' USING ERRCODE = '22023';
  END IF;
  UPDATE public.work_order SET actual_cost_cents = p_cents WHERE id = w.id;
  RETURN app.work_order_reapproval_pending(w.id);
END
$$;
--> statement-breakpoint

-- 9. Owners and members with the approval right decide in the app (aal1 is enough, like the
--    rest of the owner side; decided 2026-12-09). Staff cannot. Repeating the same decision
--    returns the status; the opposite one is refused.
CREATE FUNCTION public.decide_quote(
  p_id uuid, p_decision public.approval_decision, p_reason text DEFAULT NULL, p_device text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  q public.quote;
  m public.customer_member;
  v_previous public.approval_decision;
  v_reason text := nullif(trim(p_reason), '');
  v_device text := nullif(trim(p_device), '');
BEGIN
  SELECT * INTO q FROM public.quote
   WHERE id = p_id AND tenant_id = app.tenant_id() AND deleted_at IS NULL AND sent_at IS NOT NULL
   FOR UPDATE;
  IF NOT FOUND
     OR EXISTS (SELECT 1 FROM public.profiles s WHERE s.id = auth.uid() AND s.role IS NOT NULL)
     OR NOT app.is_property_member(q.property_id) THEN
    RAISE EXCEPTION 'Quote not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT cm.* INTO m
    FROM public.customer_member cm
    JOIN public.property p ON p.id = q.property_id AND p.customer_id = cm.customer_id
   WHERE cm.profile_id = auth.uid() AND cm.tenant_id = q.tenant_id AND cm.deleted_at IS NULL
   ORDER BY (cm.role = 'owner') DESC, cm.can_approve DESC
   LIMIT 1;
  IF NOT coalesce(m.role = 'owner' OR m.can_approve, false) THEN
    RAISE EXCEPTION 'You need the approval right to decide on quotes' USING ERRCODE = '42501';
  END IF;
  IF q.status IN ('approved', 'rejected') THEN
    SELECT a.decision INTO v_previous FROM public.approval a WHERE a.quote_id = q.id;
    IF v_previous = p_decision THEN
      RETURN q.status::text;
    END IF;
    RAISE EXCEPTION 'The quote is already decided' USING ERRCODE = '55000';
  END IF;
  IF q.status <> 'sent' THEN
    RAISE EXCEPTION 'The quote is no longer open' USING ERRCODE = '55000';
  END IF;
  IF p_decision IS NULL OR length(v_reason) > 500 OR length(v_device) > 200 THEN
    RAISE EXCEPTION 'The decision is not valid' USING ERRCODE = '22023';
  END IF;
  PERFORM app.apply_quote_decision(q, p_decision, 'app', m.id, v_reason, v_device, NULL, NULL);
  RETURN p_decision::text;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.quote_line_rules(), app.quote_total_from_lines(), app.quote_rules(), app.approval_append_only(), app.approval_evidence_rules(), app.quote_contract(uuid, uuid), app.latest_approved_quote(uuid), app.work_order_reapproval_pending(uuid), app.office_quote(uuid), app.apply_quote_decision(public.quote, public.approval_decision, public.approval_channel, uuid, text, text, public.written_source, timestamptz), app.withdraw_quotes_of_cancelled_order(), app.work_order_reapproval_guard() FROM public;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.create_quote(uuid, text, date, uuid, uuid), public.update_quote(uuid, text, date), public.save_quote_line(uuid, jsonb), public.remove_quote_line(uuid), public.send_quote(uuid), public.withdraw_quote(uuid, text), public.record_quote_decision(uuid, public.approval_decision, public.approval_channel, uuid, text, public.written_source, timestamptz), public.add_quote_evidence(uuid, uuid, text, text, integer), public.remove_quote_evidence(uuid), public.set_work_order_actual_cost(uuid, integer), public.decide_quote(uuid, public.approval_decision, text, text) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.create_quote(uuid, text, date, uuid, uuid), public.update_quote(uuid, text, date), public.save_quote_line(uuid, jsonb), public.remove_quote_line(uuid), public.send_quote(uuid), public.withdraw_quote(uuid, text), public.record_quote_decision(uuid, public.approval_decision, public.approval_channel, uuid, text, public.written_source, timestamptz), public.add_quote_evidence(uuid, uuid, text, text, integer), public.remove_quote_evidence(uuid), public.set_work_order_actual_cost(uuid, integer), public.decide_quote(uuid, public.approval_decision, text, text) TO authenticated;
--> statement-breakpoint

-- 10. What owners and members see of quotes (decided 2026-12-09): sent and decided quotes of
--     their properties, never drafts, never the internal cost price or the original list price;
--     the decision history with who decided on their side; evidence linked to a decision. Like
--     the owner_report views (0016): the owner's rights, filtering themselves, security_barrier,
--     read-only.
CREATE VIEW public.owner_quote WITH (security_barrier) AS
SELECT q.id, q.work_order_id, q.property_id, w.type AS work_order_type, q.status, q.currency, q.total_cents,
       q.description, q.proposed_date, q.sent_at, q.deadline_at, q.withdrawn_at, q.replaces_quote_id,
       EXISTS (
         SELECT 1 FROM public.customer_member cm JOIN public.property p ON p.customer_id = cm.customer_id
          WHERE p.id = q.property_id AND cm.profile_id = auth.uid() AND cm.deleted_at IS NULL
            AND (cm.role = 'owner' OR cm.can_approve)
       ) AS may_decide
  FROM public.quote q
  JOIN public.work_order w ON w.id = q.work_order_id
 WHERE q.sent_at IS NOT NULL
   AND q.deleted_at IS NULL
   AND q.tenant_id = app.tenant_id()
   AND app.is_property_member(q.property_id);
--> statement-breakpoint
CREATE VIEW public.owner_quote_line WITH (security_barrier) AS
SELECT l.id, l.quote_id, l.position, l.kind, l.description, l.unit, l.quantity_milli, l.unit_price_cents,
       l.line_total_cents, (l.original_currency IS NOT NULL) AS converted
  FROM public.quote_line l
  JOIN public.quote q ON q.id = l.quote_id
 WHERE l.deleted_at IS NULL
   AND q.sent_at IS NOT NULL
   AND q.deleted_at IS NULL
   AND q.tenant_id = app.tenant_id()
   AND app.is_property_member(q.property_id);
--> statement-breakpoint
CREATE VIEW public.owner_approval WITH (security_barrier) AS
SELECT a.id, a.quote_id, a.decision, a.amount_cents, a.currency, a.decided_at, a.channel,
       pr.full_name AS approver_name, a.reason, a.written_source, a.message_at
  FROM public.approval a
  JOIN public.quote q ON q.id = a.quote_id
  LEFT JOIN public.customer_member cm ON cm.id = a.member_id
  LEFT JOIN public.profiles pr ON pr.id = cm.profile_id
 WHERE q.deleted_at IS NULL
   AND q.tenant_id = app.tenant_id()
   AND app.is_property_member(q.property_id);
--> statement-breakpoint
CREATE VIEW public.owner_approval_evidence WITH (security_barrier) AS
SELECT e.id, e.quote_id, e.approval_id, e.storage_path, e.content_type, e.created_at
  FROM public.approval_evidence e
  JOIN public.quote q ON q.id = e.quote_id
 WHERE e.approval_id IS NOT NULL
   AND e.deleted_at IS NULL
   AND q.deleted_at IS NULL
   AND q.tenant_id = app.tenant_id()
   AND app.is_property_member(q.property_id);
--> statement-breakpoint
REVOKE ALL ON TABLE public.owner_quote, public.owner_quote_line, public.owner_approval, public.owner_approval_evidence FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.owner_quote, public.owner_quote_line, public.owner_approval, public.owner_approval_evidence TO authenticated;
