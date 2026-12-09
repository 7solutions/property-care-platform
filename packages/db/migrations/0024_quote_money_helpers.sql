-- Quotes and approvals (docs/fsd.md §4.2; decided 2026-12-09), part 1: the money helpers the
-- quote tables use in their computed columns (migration 0025), so they must exist first.

-- 1. The one rounding rule for money: half up (half away from zero), provisional until the
--    accountant confirms (docs/decisions.md). Postgres round(numeric) rounds half away from
--    zero; the shared TypeScript helper divideRounded does the same, and a test compares both.
CREATE FUNCTION app.round_money(p_value numeric) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = ''
AS $$ SELECT round(p_value)::integer $$;
--> statement-breakpoint

-- 2. Conversion at the fixed rate 1 EUR = 1.95583 BAM (rule 5), rounded with round_money, like
--    the shared convertMoney.
CREATE FUNCTION app.convert_cents(p_cents integer, p_from public.currency, p_to public.currency) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_from = p_to THEN p_cents
    WHEN p_to = 'BAM' THEN app.round_money(p_cents::numeric * 195583 / 100000)
    ELSE app.round_money(p_cents::numeric * 100000 / 195583)
  END
$$;
--> statement-breakpoint

-- 3. Re-approval after the actual cost (decided 2026-12-09): more than 10 % above the approved
--    total (compared in whole numbers: actual × 100 > approved × 110), or an automatically
--    approved quote ending above the limit it was approved under. The shared needsReapproval
--    is the same rule; a test compares both.
CREATE FUNCTION app.reapproval_needed(
  p_actual_cents integer, p_approved_cents integer, p_channel text, p_limit_cents integer
) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = ''
AS $$
  SELECT p_actual_cents IS NOT NULL AND (
    p_actual_cents::bigint * 100 > p_approved_cents::bigint * 110
    OR (p_channel = 'auto' AND p_limit_cents IS NOT NULL AND p_actual_cents > p_limit_cents)
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.round_money(numeric), app.convert_cents(integer, public.currency, public.currency), app.reapproval_needed(integer, integer, text, integer) FROM public;
