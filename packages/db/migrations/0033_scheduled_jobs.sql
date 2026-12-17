CREATE TYPE "public"."job_name" AS ENUM('monthly_visits', 'storage_cleanup', 'idempotency_expiry', 'quote_reminders', 'contract_end');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('running', 'succeeded', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "job_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"job" "job_name" NOT NULL,
	"period" text,
	"status" "job_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	CONSTRAINT "job_run_finished" CHECK (("job_run"."status" = 'running') = ("job_run"."finished_at" is null)),
	CONSTRAINT "job_run_error_length" CHECK (length("job_run"."error") <= 1000),
	CONSTRAINT "job_run_period_length" CHECK (length("job_run"."period") <= 20),
	CONSTRAINT "job_run_counts_object" CHECK (jsonb_typeof("job_run"."counts") = 'object')
);
--> statement-breakpoint
ALTER TABLE "job_run" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "photo" ADD COLUMN "storage_removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "owner_reminder_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "dispatcher_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "job" text;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN "suggested_technician_id" uuid;--> statement-breakpoint
ALTER TABLE "job_run" ADD CONSTRAINT "job_run_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_run_tenant_job_started_idx" ON "job_run" USING btree ("tenant_id","job","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "job_run_one_running" ON "job_run" USING btree ("tenant_id","job") WHERE "job_run"."status" = 'running';--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_suggested_technician_fk" FOREIGN KEY ("suggested_technician_id","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "job_run_select" ON "job_run" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) = 'admin');--> statement-breakpoint

-- Scheduled jobs (decided 2026-12-17, docs/decisions.md). pg_cron runs them inside each
-- database (section 9), so no machine connects to run them and a development machine never
-- reaches production through them. Each job runs per tenant, in its own subtransaction, and is
-- recorded in job_run. Every job is safe to run twice.

-- 1. Job runs. Nobody writes them directly: the functions below do. Admins of the tenant read
--    them (policy above); the service role reads them (end-to-end checks).
REVOKE ALL ON TABLE public.job_run FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.job_run TO authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.job_run FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint

-- 2. Which environment this database is. Not part of any migration's data: set once per
--    project (development: pnpm jobs:setup; production: the runbook, before anything else).
--    Development-only shortcuts (shorter cleanup ages for the end-to-end run, pnpm jobs:run)
--    require 'development'. One row; a per-database setting, not tenant data.
CREATE TABLE app.deployment (
  environment text PRIMARY KEY CHECK (environment IN ('development', 'staging', 'production'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX deployment_one_row ON app.deployment ((true));
--> statement-breakpoint
REVOKE ALL ON TABLE app.deployment FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION app.environment() RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT coalesce((SELECT d.environment FROM app.deployment d LIMIT 1), 'unknown')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.environment() FROM public, anon, authenticated, service_role;
--> statement-breakpoint

-- 3. Audit: a change made by a scheduled job has no user; the job's name is recorded instead
--    (app.job, set by app.run_job for its transaction).
CREATE OR REPLACE FUNCTION app.write_audit(
  p_tenant_id uuid, p_object_type text, p_object_id uuid,
  p_action public.audit_action, p_old jsonb, p_new jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.audit_log (tenant_id, actor_id, object_type, object_id, action, old_values, new_values, job)
  VALUES (
    p_tenant_id,
    coalesce(auth.uid(), nullif(current_setting('app.actor_id', true), '')::uuid),
    p_object_type, p_object_id, p_action, p_old, p_new,
    nullif(current_setting('app.job', true), '')
  );
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.write_audit(uuid, text, uuid, public.audit_action, jsonb, jsonb) FROM public;
--> statement-breakpoint
-- The quote's reminder states are audited (rule 7: statuses).
DROP TRIGGER audit_columns ON public.quote;
--> statement-breakpoint
CREATE TRIGGER audit_columns AFTER INSERT OR UPDATE ON public.quote FOR EACH ROW EXECUTE FUNCTION app.audit_columns('status', 'currency', 'total_cents', 'replaces_quote_id', 'contract_id', 'limit_without_approval_cents', 'emergency_limit_cents', 'sent_at', 'deadline_at', 'withdraw_reason', 'deleted_at', 'owner_reminder_at', 'dispatcher_alert_at');
--> statement-breakpoint

-- 4. The date a visit falls on: its window's local date, or else its place in its month. Visit k
--    of n falls on day 1 + floor((k - 1) · days in the month / n): with two a month, the 1st and
--    the 15th or 16th.
CREATE FUNCTION app.visit_date(p_window_from timestamptz, p_month date, p_number integer, p_per_month integer)
RETURNS date
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT coalesce(
    (p_window_from AT TIME ZONE 'Europe/Sarajevo')::date,
    p_month + ((p_number - 1) * (((p_month + interval '1 month')::date - p_month)) / greatest(p_per_month, 1))
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.visit_date(timestamptz, date, integer, integer) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.visit_date(timestamptz, date, integer, integer) TO authenticated, service_role;
--> statement-breakpoint

-- 5. Monthly visits (AP-40) as in migration 0014, with two changes decided 2026-12-17:
--    a contract ending within the month gets only the visits on or before its end date, and each
--    visit suggests the technician of the property's most recent visit who is still an active
--    technician. The visits stay unassigned drafts: a suggestion gives no access and sends
--    nothing; the dispatcher turns it into the assignment.
CREATE OR REPLACE FUNCTION public.generate_monthly_visits(p_month date, p_tenant uuid DEFAULT NULL) RETURNS integer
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
    (tenant_id, property_id, type, origin, contract_id, visit_month, visit_number, checklist_template_id,
     suggested_technician_id)
  SELECT c.tenant_id, c.property_id, 'visit', 'package', c.id, month_start, n.number,
         coalesce(
           (SELECT t.id FROM public.checklist_template t
             WHERE t.tenant_id = c.tenant_id AND t.work_order_type = 'visit'
               AND t.package_id = c.package_id AND t.active AND t.deleted_at IS NULL),
           (SELECT t.id FROM public.checklist_template t
             WHERE t.tenant_id = c.tenant_id AND t.work_order_type = 'visit'
               AND t.package_id IS NULL AND t.active AND t.deleted_at IS NULL)),
         (SELECT w.technician_id FROM public.work_order w
            JOIN public.profiles pr ON pr.id = w.technician_id AND pr.tenant_id = w.tenant_id
                 AND pr.role = 'technician' AND pr.deleted_at IS NULL
           WHERE w.property_id = c.property_id AND w.type = 'visit' AND w.status <> 'cancelled'
             AND w.deleted_at IS NULL
           ORDER BY w.window_from DESC NULLS LAST, w.created_at DESC
           LIMIT 1)
    FROM public.contract c
    JOIN public.property p ON p.id = c.property_id AND p.deleted_at IS NULL
    CROSS JOIN LATERAL generate_series(1, c.visits_per_month) AS n(number)
   WHERE c.deleted_at IS NULL
     AND (c.status = 'active' OR (c.status = 'ended' AND c.end_date IS NOT NULL))
     AND c.start_date <= month_end
     AND (c.end_date IS NULL OR c.end_date >= month_start)
     AND (c.end_date IS NULL OR app.visit_date(NULL, month_start, n.number, c.visits_per_month) <= c.end_date)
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
--> statement-breakpoint
-- A suggestion names an active technician of the work order's tenant, like an assignment.
CREATE FUNCTION app.work_order_suggestion_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.suggested_technician_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.suggested_technician_id IS DISTINCT FROM OLD.suggested_technician_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = NEW.suggested_technician_id AND p.tenant_id = NEW.tenant_id
          AND p.role = 'technician' AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'The suggested technician must be an active technician of this tenant' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.work_order_suggestion_rules() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER work_order_suggestion_rules BEFORE INSERT OR UPDATE OF suggested_technician_id ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.work_order_suggestion_rules();
--> statement-breakpoint

-- 6. The end of a contract. contract_rules (migration 0026) refuses every change to a contract
--    whose end date has passed, which is right for users. The one change it now lets through is
--    the derived status made real: active to ended, nothing else, once the end date is past
--    (the daily job, section 8).
CREATE OR REPLACE FUNCTION app.contract_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  is_user boolean := current_user = 'authenticated';
  is_admin boolean := app.staff_role() = 'admin';
  today date := (now() AT TIME ZONE 'Europe/Sarajevo')::date;
  package_changed boolean;
  pkg record;
  -- The chosen package's price, set only when the package changes.
  package_price integer;
BEGIN
  -- Logged-in users other than office staff are refused by the policies; let them report it.
  IF is_user AND app.staff_role() IS DISTINCT FROM 'admin' AND app.staff_role() IS DISTINCT FROM 'dispatcher' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'active' AND NEW.status = 'ended' AND OLD.end_date < today
       AND (to_jsonb(NEW) - 'status' - 'updated_at') = (to_jsonb(OLD) - 'status' - 'updated_at') THEN
      RETURN NEW;
    END IF;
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
    package_price := pkg.price_cents;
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
       (package_changed AND NEW.price_cents IS DISTINCT FROM package_price)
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
-- When a contract ends (the daily job, or an admin setting the end date), its visits after the
-- end date that are still unassigned drafts are cancelled ("contract_ended", shown from the
-- locales), audited as the admin or the job. Visits with a technician, scheduled or in progress
-- stay: the office sees them in public.visits_after_contract_end(). A cancelled visit is never
-- generated again; the office can restore it when the contract is extended.
CREATE FUNCTION app.cancel_visits_after_contract_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'draft' OR NEW.deleted_at IS NOT NULL OR NEW.end_date IS NULL
     OR (NEW.end_date IS NOT DISTINCT FROM OLD.end_date AND NEW.status IS NOT DISTINCT FROM OLD.status) THEN
    RETURN NULL;
  END IF;
  UPDATE public.work_order w
     SET status = 'cancelled', cancel_reason = 'contract_ended'
   WHERE w.contract_id = NEW.id AND w.type = 'visit' AND w.status = 'draft'
     AND w.technician_id IS NULL AND w.deleted_at IS NULL
     AND app.visit_date(w.window_from, w.visit_month, w.visit_number, NEW.visits_per_month) > NEW.end_date;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.cancel_visits_after_contract_end() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER cancel_visits_after_contract_end AFTER UPDATE OF status, end_date ON public.contract FOR EACH ROW EXECUTE FUNCTION app.cancel_visits_after_contract_end();
--> statement-breakpoint
-- A visit planned after its contract's end: a technician is assigned, or it is scheduled or in
-- progress. The office decides (cancel, or extend the contract).
CREATE FUNCTION app.is_visit_after_contract_end(w public.work_order, c public.contract) RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT w.type = 'visit' AND w.deleted_at IS NULL AND c.deleted_at IS NULL AND c.end_date IS NOT NULL
     AND (w.status IN ('scheduled', 'in_progress') OR (w.status = 'draft' AND w.technician_id IS NOT NULL))
     AND app.visit_date(w.window_from, w.visit_month, w.visit_number, c.visits_per_month) > c.end_date
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_visit_after_contract_end(public.work_order, public.contract) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.is_visit_after_contract_end(public.work_order, public.contract) TO authenticated;
--> statement-breakpoint
-- The office's list of those visits (portal dashboard). Runs as the caller, under the policies.
CREATE FUNCTION public.visits_after_contract_end()
RETURNS TABLE (
  work_order_id uuid, property_id uuid, property_name text, contract_id uuid, contract_end date,
  status public.work_order_status, technician_id uuid, window_from timestamptz, visit_month date
)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT w.id, w.property_id, p.name, c.id, c.end_date, w.status, w.technician_id, w.window_from, w.visit_month
    FROM public.work_order w
    JOIN public.contract c ON c.id = w.contract_id
    JOIN public.property p ON p.id = w.property_id
   WHERE (SELECT app.staff_role()) IN ('admin', 'dispatcher')
     AND w.tenant_id = (SELECT app.tenant_id())
     AND app.is_visit_after_contract_end(w, c)
   ORDER BY w.window_from NULLS FIRST, w.visit_month, p.name
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visits_after_contract_end() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visits_after_contract_end() TO authenticated;
--> statement-breakpoint

-- 7. Running a job for a tenant: begin (or skip an overlapping run), finish, fail.
--    An advisory lock per job and tenant keeps two runs of the same database apart; a run left
--    'running' (the Storage cleanup spans several calls) makes another skip for an hour, after
--    which it counts as abandoned.
CREATE FUNCTION app.job_begin(p_job public.job_name, p_tenant uuid, p_period text) RETURNS uuid
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  run_id uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('job:' || p_job::text || ':' || p_tenant::text, 0)) THEN
    INSERT INTO public.job_run (tenant_id, job, period, status, started_at, finished_at, error)
    VALUES (p_tenant, p_job, p_period, 'skipped', clock_timestamp(), clock_timestamp(), 'overlap');
    RETURN NULL;
  END IF;
  UPDATE public.job_run r
     SET status = 'failed', finished_at = clock_timestamp(), error = 'abandoned'
   WHERE r.tenant_id = p_tenant AND r.job = p_job AND r.status = 'running'
     AND r.started_at < clock_timestamp() - interval '1 hour';
  IF EXISTS (SELECT 1 FROM public.job_run r WHERE r.tenant_id = p_tenant AND r.job = p_job AND r.status = 'running') THEN
    INSERT INTO public.job_run (tenant_id, job, period, status, started_at, finished_at, error)
    VALUES (p_tenant, p_job, p_period, 'skipped', clock_timestamp(), clock_timestamp(), 'overlap');
    RETURN NULL;
  END IF;
  INSERT INTO public.job_run (tenant_id, job, period, status, started_at)
  VALUES (p_tenant, p_job, p_period, 'running', clock_timestamp())
  RETURNING id INTO run_id;
  RETURN run_id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION app.job_finish(p_run uuid, p_counts jsonb, p_error text) RETURNS void
LANGUAGE sql SET search_path = ''
AS $$
  UPDATE public.job_run
     SET status = CASE WHEN p_error IS NULL THEN 'succeeded'::public.job_status ELSE 'failed'::public.job_status END,
         finished_at = clock_timestamp(), counts = coalesce(p_counts, '{}'::jsonb), error = left(p_error, 1000)
   WHERE id = p_run AND status = 'running'
$$;
--> statement-breakpoint
CREATE FUNCTION app.job_failed(p_job public.job_name, p_tenant uuid, p_period text, p_error text) RETURNS void
LANGUAGE sql SET search_path = ''
AS $$
  INSERT INTO public.job_run (tenant_id, job, period, status, started_at, finished_at, error)
  VALUES (p_tenant, p_job, p_period, 'failed', clock_timestamp(), clock_timestamp(), left(coalesce(p_error, 'error'), 1000))
$$;
--> statement-breakpoint

-- 8. The jobs, per tenant. p_now is the time the job acts at (always now() from pg_cron; tests
--    and the development end-to-end run pass another), except the end of contracts, which follows
--    contract_rules and always uses now().

-- Next month's visits, from the 20th (local) on; every day after it creates nothing new.
CREATE FUNCTION app.job_monthly_visits(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  local_now timestamp := p_now AT TIME ZONE 'Europe/Sarajevo';
BEGIN
  IF extract(day FROM local_now) < 20 THEN
    RETURN jsonb_build_object('created', 0,
      'waitingFor', to_char(date_trunc('month', local_now) + interval '19 days', 'YYYY-MM-DD'));
  END IF;
  RETURN jsonb_build_object('created', public.generate_monthly_visits(
    (date_trunc('month', local_now) + interval '1 month')::date, p_tenant));
END
$$;
--> statement-breakpoint
-- Expired Idempotency-Key rows (30 days, migration 0031) and job runs older than 90 days.
CREATE FUNCTION app.job_idempotency_expiry(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  keys integer;
  runs integer;
BEGIN
  DELETE FROM public.api_idempotency i WHERE i.tenant_id = p_tenant AND i.expires_at <= p_now;
  GET DIAGNOSTICS keys = ROW_COUNT;
  DELETE FROM public.job_run r
   WHERE r.tenant_id = p_tenant AND r.status <> 'running' AND r.started_at < p_now - interval '90 days';
  GET DIAGNOSTICS runs = ROW_COUNT;
  RETURN jsonb_build_object('keys', keys, 'runs', runs);
END
$$;
--> statement-breakpoint
-- Quote reminder states: the owner's reminder 24 hours before the deadline, the dispatcher's
-- alert at it; each recorded once, at the time of the run, for sent quotes only.
CREATE FUNCTION app.job_quote_reminders(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  reminders integer;
  alerts integer;
BEGIN
  WITH due AS (
    SELECT q.id,
           q.owner_reminder_at IS NULL AND p_now >= q.deadline_at - interval '24 hours' AS remind,
           q.dispatcher_alert_at IS NULL AND p_now >= q.deadline_at AS alert
      FROM public.quote q
     WHERE q.tenant_id = p_tenant AND q.status = 'sent' AND q.deleted_at IS NULL
       AND q.deadline_at IS NOT NULL
       AND (q.owner_reminder_at IS NULL OR q.dispatcher_alert_at IS NULL)
       FOR UPDATE
  ), changed AS (
    UPDATE public.quote q
       SET owner_reminder_at = CASE WHEN d.remind THEN p_now ELSE q.owner_reminder_at END,
           dispatcher_alert_at = CASE WHEN d.alert THEN p_now ELSE q.dispatcher_alert_at END
      FROM due d
     WHERE q.id = d.id AND (d.remind OR d.alert)
    RETURNING d.remind, d.alert
  )
  SELECT count(*) FILTER (WHERE c.remind), count(*) FILTER (WHERE c.alert)
    INTO reminders, alerts
    FROM changed c;
  RETURN jsonb_build_object('reminders', reminders, 'alerts', alerts);
END
$$;
--> statement-breakpoint
-- Active contracts whose end date has passed become 'ended' (audited as the job); their later
-- unassigned draft visits are cancelled by the trigger in section 6. Counts what was cancelled
-- and the visits left for the office (planned after the end).
CREATE FUNCTION app.job_contract_end(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Europe/Sarajevo')::date;
  ids uuid[];
  cancelled integer;
  flagged integer;
BEGIN
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO ids
    FROM public.contract c
   WHERE c.tenant_id = p_tenant AND c.status = 'active' AND c.deleted_at IS NULL AND c.end_date < today;
  IF cardinality(ids) = 0 THEN
    RETURN jsonb_build_object('ended', 0, 'cancelledVisits', 0, 'flaggedVisits', 0);
  END IF;
  SELECT count(*) INTO cancelled
    FROM public.work_order w JOIN public.contract c ON c.id = w.contract_id
   WHERE c.id = ANY (ids) AND w.type = 'visit' AND w.status = 'draft' AND w.technician_id IS NULL
     AND w.deleted_at IS NULL
     AND app.visit_date(w.window_from, w.visit_month, w.visit_number, c.visits_per_month) > c.end_date;
  UPDATE public.contract c SET status = 'ended' WHERE c.id = ANY (ids);
  SELECT count(*) INTO flagged
    FROM public.work_order w JOIN public.contract c ON c.id = w.contract_id
   WHERE c.id = ANY (ids) AND app.is_visit_after_contract_end(w, c);
  RETURN jsonb_build_object('ended', cardinality(ids), 'cancelledVisits', cancelled, 'flaggedVisits', flagged);
END
$$;
--> statement-breakpoint
-- pg_cron's entry point (and pnpm jobs:run on development): one job for every tenant, or one.
-- A tenant whose job fails is rolled back and recorded as failed; the others still run.
CREATE FUNCTION app.run_job(p_job public.job_name, p_now timestamptz DEFAULT now(), p_tenant uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  t record;
  run_id uuid;
  counts jsonb;
  period text;
  summary jsonb := '{}'::jsonb;
BEGIN
  IF p_job = 'storage_cleanup' THEN
    RAISE EXCEPTION 'The storage cleanup runs in the Edge Function: use app.request_storage_cleanup()' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('app.job', p_job::text, true);
  IF p_job = 'monthly_visits' THEN
    period := to_char(date_trunc('month', p_now AT TIME ZONE 'Europe/Sarajevo') + interval '1 month', 'YYYY-MM');
  END IF;
  FOR t IN SELECT tn.id FROM public.tenant tn
            WHERE tn.deleted_at IS NULL AND (p_tenant IS NULL OR tn.id = p_tenant)
            ORDER BY tn.id LOOP
    BEGIN
      run_id := app.job_begin(p_job, t.id, period);
      IF run_id IS NULL THEN
        summary := summary || jsonb_build_object(t.id::text, 'skipped');
      ELSE
        counts := CASE p_job
          WHEN 'monthly_visits' THEN app.job_monthly_visits(t.id, p_now)
          WHEN 'idempotency_expiry' THEN app.job_idempotency_expiry(t.id, p_now)
          WHEN 'quote_reminders' THEN app.job_quote_reminders(t.id, p_now)
          WHEN 'contract_end' THEN app.job_contract_end(t.id)
        END;
        PERFORM app.job_finish(run_id, counts, NULL);
        summary := summary || jsonb_build_object(t.id::text, 'succeeded');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM app.job_failed(p_job, t.id, period, SQLERRM);
      summary := summary || jsonb_build_object(t.id::text, 'failed');
    END;
  END LOOP;
  PERFORM set_config('app.job', '', true);
  RETURN summary;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.job_begin(public.job_name, uuid, text), app.job_finish(uuid, jsonb, text),
  app.job_failed(public.job_name, uuid, text, text), app.job_monthly_visits(uuid, timestamptz),
  app.job_idempotency_expiry(uuid, timestamptz), app.job_quote_reminders(uuid, timestamptz),
  app.job_contract_end(uuid), app.run_job(public.job_name, timestamptz, uuid)
  FROM public, anon, authenticated, service_role;
--> statement-breakpoint

-- 9. The Storage cleanup runs in the Supabase Edge Function jobs-storage-cleanup (supabase/
--    functions): objects are removed only through the Storage API, never from storage.objects.
--    pg_cron asks for it through pg_net with the URL and a secret from Vault (set per project,
--    docs/runbook.md); the function calls the three functions below with the service role.
CREATE FUNCTION app.request_storage_cleanup() RETURNS bigint
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  url text;
  secret text;
  request_id bigint;
  t record;
BEGIN
  IF to_regnamespace('net') IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
    EXECUTE 'SELECT (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = $1),
                    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = $2)'
      INTO url, secret USING 'pcp_jobs_function_url', 'pcp_jobs_secret';
  END IF;
  IF url IS NULL OR secret IS NULL THEN
    FOR t IN SELECT tn.id FROM public.tenant tn WHERE tn.deleted_at IS NULL ORDER BY tn.id LOOP
      PERFORM app.job_failed('storage_cleanup', t.id, NULL,
        'not configured: pg_net, Vault secret pcp_jobs_function_url or pcp_jobs_secret missing');
    END LOOP;
    RETURN NULL;
  END IF;
  EXECUTE 'SELECT net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 150000)'
    INTO request_id
    USING url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-pcp-jobs-secret', secret);
  RETURN request_id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.request_storage_cleanup() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
-- Starts a cleanup run for every tenant whose cleanup is not running already.
CREATE FUNCTION public.storage_cleanup_begin() RETURNS TABLE (run_id uuid, tenant_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  t record;
  started uuid;
BEGIN
  FOR t IN SELECT tn.id FROM public.tenant tn WHERE tn.deleted_at IS NULL ORDER BY tn.id LOOP
    started := app.job_begin('storage_cleanup', t.id, NULL);
    IF started IS NOT NULL THEN
      run_id := started;
      tenant_id := t.id;
      RETURN NEXT;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
-- The objects to remove for a running cleanup's tenant (its prefix in both buckets): objects
-- older than a day without a row (unconfirmed uploads, hard-deleted rows), and the objects of
-- photos removed more than 7 days ago (decided 2026-12-17). Evidence of approvals with a row is
-- never removed. Shorter ages are accepted only by a database marked as development.
CREATE FUNCTION public.storage_cleanup_candidates(
  p_run uuid, p_limit integer DEFAULT 500,
  p_orphan_age interval DEFAULT interval '1 day', p_deleted_age interval DEFAULT interval '7 days'
) RETURNS TABLE (bucket text, path text, photo_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  run_tenant uuid;
  orphan_age interval := coalesce(p_orphan_age, interval '1 day');
  deleted_age interval := coalesce(p_deleted_age, interval '7 days');
  prefix text;
BEGIN
  SELECT r.tenant_id INTO run_tenant FROM public.job_run r
   WHERE r.id = p_run AND r.job = 'storage_cleanup' AND r.status = 'running';
  IF run_tenant IS NULL THEN
    RAISE EXCEPTION 'This is not a running storage cleanup' USING ERRCODE = 'P0002';
  END IF;
  IF app.environment() <> 'development' THEN
    orphan_age := greatest(orphan_age, interval '1 day');
    deleted_age := greatest(deleted_age, interval '7 days');
  END IF;
  prefix := run_tenant::text || '/';
  RETURN QUERY
    SELECT x.bucket, x.path, x.photo_id FROM (
      SELECT o.bucket_id::text AS bucket, o.name::text AS path, NULL::uuid AS photo_id
        FROM storage.objects o
       WHERE o.bucket_id IN ('property-photos', 'approval-evidence')
         AND left(o.name, length(prefix)) = prefix
         AND o.created_at < now() - orphan_age
         AND NOT EXISTS (SELECT 1 FROM public.photo p
                          WHERE o.bucket_id = 'property-photos' AND p.storage_path = o.name)
         AND NOT EXISTS (SELECT 1 FROM public.approval_evidence e
                          WHERE o.bucket_id = 'approval-evidence' AND e.storage_path = o.name)
      UNION ALL
      SELECT 'property-photos', p.storage_path, p.id
        FROM public.photo p
       WHERE p.tenant_id = run_tenant AND p.deleted_at < now() - deleted_age
         AND p.storage_removed_at IS NULL
    ) x
    ORDER BY x.bucket, x.path
    LIMIT least(greatest(coalesce(p_limit, 500), 1), 1000);
END
$$;
--> statement-breakpoint
-- Records a cleanup's result: the removed photos' objects (by path) are marked, the run ends as
-- succeeded, or failed with the error. Objects that were not removed stay candidates.
CREATE FUNCTION public.storage_cleanup_finish(p_run uuid, p_removed text[], p_counts jsonb, p_error text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  run_tenant uuid;
  marked integer;
BEGIN
  SELECT r.tenant_id INTO run_tenant FROM public.job_run r
   WHERE r.id = p_run AND r.job = 'storage_cleanup' AND r.status = 'running'
     FOR UPDATE;
  IF run_tenant IS NULL THEN
    RAISE EXCEPTION 'This is not a running storage cleanup' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.photo p SET storage_removed_at = now()
   WHERE p.tenant_id = run_tenant AND p.storage_path = ANY (coalesce(p_removed, '{}'))
     AND p.deleted_at IS NOT NULL AND p.storage_removed_at IS NULL;
  GET DIAGNOSTICS marked = ROW_COUNT;
  PERFORM app.job_finish(p_run,
    (CASE WHEN jsonb_typeof(p_counts) = 'object' THEN p_counts ELSE '{}'::jsonb END)
      || jsonb_build_object('photosMarked', marked),
    nullif(left(p_error, 1000), ''));
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.storage_cleanup_begin(), public.storage_cleanup_candidates(uuid, integer, interval, interval),
  public.storage_cleanup_finish(uuid, text[], jsonb, text)
  FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.storage_cleanup_begin(), public.storage_cleanup_candidates(uuid, integer, interval, interval),
  public.storage_cleanup_finish(uuid, text[], jsonb, text)
  TO service_role;
--> statement-breakpoint

-- 10. The schedule (UTC; Sarajevo is UTC+1, in summer UTC+2). Only where pg_cron is available
--     (Supabase); the tests call the functions directly. cron.schedule replaces a job of the same
--     name, so running this again changes nothing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
    EXECUTE $s$SELECT cron.schedule('pcp-contract-end', '30 0 * * *', 'SELECT app.run_job(''contract_end'')')$s$;
    EXECUTE $s$SELECT cron.schedule('pcp-idempotency-expiry', '35 0 * * *', 'SELECT app.run_job(''idempotency_expiry'')')$s$;
    EXECUTE $s$SELECT cron.schedule('pcp-storage-cleanup', '45 0 * * *', 'SELECT app.request_storage_cleanup()')$s$;
    EXECUTE $s$SELECT cron.schedule('pcp-monthly-visits', '0 1 20-31 * *', 'SELECT app.run_job(''monthly_visits'')')$s$;
    EXECUTE $s$SELECT cron.schedule('pcp-quote-reminders', '*/15 * * * *', 'SELECT app.run_job(''quote_reminders'')')$s$;
  END IF;
END
$$;
