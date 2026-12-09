-- Fix: app.contract_rules (migration 0011) read pkg.price_cents in the price check that runs on
-- every insert and update. pkg is a record assigned only when the package changes, and
-- PL/pgSQL plans an expression the first time it runs, which needs the record's shape. On a
-- connection whose first contract statement was an update without a package change (a fresh
-- connection, or after cached plans were dropped), every such update failed with
-- "record pkg is not assigned yet": activating a contract, changing its limits, setting its end
-- date. The price check now reads package_price, an integer set in the same branch as pkg.
-- Nothing else changes.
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
