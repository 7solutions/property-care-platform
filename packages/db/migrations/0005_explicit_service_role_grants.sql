-- Explicit privileges for the service role (trusted server code, e.g. admin actions).
-- Default privileges on new public tables differ between Supabase projects: older ones
-- grant everything, newer ones only TRUNCATE, REFERENCES and TRIGGER. Start from nothing
-- and grant what server code needs, so the result is the same in every project.
-- TRUNCATE is never granted: it skips row triggers (audit log, last active admin).
REVOKE ALL ON TABLE public.tenant, public.profiles, public.customer, public.customer_member, public.audit_log FROM service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant, public.profiles, public.customer, public.customer_member TO service_role;
--> statement-breakpoint
-- audit_log is written only by triggers and app functions (SECURITY DEFINER).
GRANT SELECT ON TABLE public.audit_log TO service_role;
--> statement-breakpoint
-- The same for anon and authenticated: 0002 revoked everything and granted what the policies
-- need; make sure no project default (e.g. TRUNCATE) is left behind.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant, public.profiles, public.customer, public.customer_member, public.audit_log FROM anon, authenticated;
