CREATE TYPE "public"."push_kind" AS ENUM('assigned', 'rescheduled', 'unassigned', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."push_status" AS ENUM('pending', 'sending', 'sent', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "push_device" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"installation_id" text NOT NULL,
	"token" text NOT NULL,
	"platform" text NOT NULL,
	"secret_hash" text NOT NULL,
	CONSTRAINT "push_device_platform" CHECK ("push_device"."platform" in ('android', 'ios'))
);
--> statement-breakpoint
ALTER TABLE "push_device" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "push_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"kind" "push_kind" NOT NULL,
	"window_from" timestamp with time zone,
	"window_to" timestamp with time zone,
	"status" "push_status" DEFAULT 'pending' NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() + interval '20 seconds' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
ALTER TABLE "push_message" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "push_ticket" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"message_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"ticket_id" text NOT NULL,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "push_ticket" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_user_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_message" ADD CONSTRAINT "push_message_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_message" ADD CONSTRAINT "push_message_user_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_message" ADD CONSTRAINT "push_message_work_order_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_ticket" ADD CONSTRAINT "push_ticket_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_ticket" ADD CONSTRAINT "push_ticket_message_fk" FOREIGN KEY ("message_id") REFERENCES "public"."push_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_ticket" ADD CONSTRAINT "push_ticket_device_fk" FOREIGN KEY ("device_id") REFERENCES "public"."push_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "push_device_installation_idx" ON "push_device" USING btree ("installation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_device_token_idx" ON "push_device" USING btree ("token");--> statement-breakpoint
CREATE INDEX "push_device_user_idx" ON "push_device" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_message_one_pending_idx" ON "push_message" USING btree ("user_id","work_order_id") WHERE "push_message"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "push_message_due_idx" ON "push_message" USING btree ("status","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "push_ticket_ticket_idx" ON "push_ticket" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "push_ticket_created_idx" ON "push_ticket" USING btree ("created_at");--> statement-breakpoint


-- Push notifications to the field app (decided 2026-12-17). A trigger on work_order writes the
-- outbox push_message by what the technician sees of an order; changes within 20 seconds are
-- merged; the Edge Function push-send (service role, started by pg_cron through pg_net) claims
-- due messages with the user's devices, sends them through Expo and records the result. The
-- message carries the order's id, the kind and the time window only.

-- 1. Grants. Users reach the tables only through register_push_device; the sender through the
--    service-role functions below (the service role may read every table).
REVOKE ALL ON TABLE public.push_device, public.push_message, public.push_ticket
  FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON TABLE public.push_device, public.push_message, public.push_ticket TO service_role;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.push_device FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.push_message FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.push_ticket FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint

-- 2. One waiting message per user and order. A newer change replaces it and waits 20 seconds
--    again; an order assigned and taken away before the message went sends nothing, and a new
--    window of an order still to be announced stays "assigned".
CREATE FUNCTION app.queue_push(p_tenant uuid, p_user uuid, p_order uuid, p_kind public.push_kind,
  p_from timestamptz, p_to timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  waiting public.push_message;
BEGIN
  SELECT * INTO waiting FROM public.push_message m
   WHERE m.user_id = p_user AND m.work_order_id = p_order AND m.status = 'pending'
     FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.push_message (tenant_id, user_id, work_order_id, kind, window_from, window_to, due_at)
    VALUES (p_tenant, p_user, p_order, p_kind, p_from, p_to, now() + interval '20 seconds');
  ELSIF waiting.kind = 'assigned' AND p_kind IN ('unassigned', 'cancelled') THEN
    DELETE FROM public.push_message m WHERE m.id = waiting.id;
  ELSE
    UPDATE public.push_message m
       SET kind = CASE WHEN waiting.kind = 'assigned' AND p_kind = 'rescheduled' THEN 'assigned'::public.push_kind ELSE p_kind END,
           window_from = p_from, window_to = p_to, due_at = now() + interval '20 seconds'
     WHERE m.id = waiting.id;
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.queue_push(uuid, uuid, uuid, public.push_kind, timestamptz, timestamptz)
  FROM public, anon, authenticated, service_role;
--> statement-breakpoint

-- 3. What the technician sees: an order is theirs while it is scheduled or in progress, not
--    removed. Never on a suggestion, a description or a priority (the app notices those itself),
--    and not on the technician's own start and finish.
CREATE FUNCTION app.work_order_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  old_open boolean := false;
  new_open boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_open := OLD.technician_id IS NOT NULL AND OLD.deleted_at IS NULL
                AND OLD.status IN ('scheduled', 'in_progress');
  END IF;
  new_open := NEW.technician_id IS NOT NULL AND NEW.deleted_at IS NULL
              AND NEW.status IN ('scheduled', 'in_progress');

  IF old_open AND NOT (new_open AND NEW.technician_id = OLD.technician_id) THEN
    IF NEW.technician_id = OLD.technician_id AND NEW.deleted_at IS NULL AND NEW.status = 'completed' THEN
      NULL;
    ELSIF NEW.technician_id = OLD.technician_id AND NEW.deleted_at IS NULL AND NEW.status = 'cancelled' THEN
      PERFORM app.queue_push(OLD.tenant_id, OLD.technician_id, NEW.id, 'cancelled', OLD.window_from, OLD.window_to);
    ELSE
      PERFORM app.queue_push(OLD.tenant_id, OLD.technician_id, NEW.id, 'unassigned', OLD.window_from, OLD.window_to);
    END IF;
  END IF;

  IF new_open AND NOT (old_open AND NEW.technician_id = OLD.technician_id) THEN
    PERFORM app.queue_push(NEW.tenant_id, NEW.technician_id, NEW.id, 'assigned', NEW.window_from, NEW.window_to);
  ELSIF new_open AND (NEW.window_from IS DISTINCT FROM OLD.window_from OR NEW.window_to IS DISTINCT FROM OLD.window_to) THEN
    PERFORM app.queue_push(NEW.tenant_id, NEW.technician_id, NEW.id, 'rescheduled', NEW.window_from, NEW.window_to);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.work_order_push() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER work_order_push AFTER INSERT OR UPDATE OF technician_id, status, window_from, window_to, deleted_at
  ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.work_order_push();
--> statement-breakpoint

-- 4. The sender (service role). push_claim marks due messages "sending" and returns them with the
--    user's devices and language; a message whose user turned notifications off, has no device
--    or was removed is skipped. A claim left "sending" for 5 minutes (the function died) is
--    claimed again. p_now is for the tests; the function always passes nothing.
CREATE FUNCTION public.push_claim(p_limit integer, p_now timestamptz DEFAULT now())
RETURNS TABLE (message_id uuid, kind public.push_kind, work_order_id uuid, window_from timestamptz,
  window_to timestamptz, language public.language, devices jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.push_message m
     SET status = 'skipped', last_error = 'notifications off, no device or user removed'
   WHERE m.status = 'pending' AND m.due_at <= p_now
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = m.user_id AND p.deleted_at IS NULL AND p.push_enabled AND p.role IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.push_device d WHERE d.user_id = p.id AND d.deleted_at IS NULL));

  RETURN QUERY
  WITH picked AS (
    SELECT m.id FROM public.push_message m
     WHERE (m.status = 'pending' AND m.due_at <= p_now)
        OR (m.status = 'sending' AND m.claimed_at <= p_now - interval '5 minutes')
     ORDER BY m.due_at
     LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
       FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.push_message m
       SET status = 'sending', claimed_at = p_now, attempts = m.attempts + 1
      FROM picked WHERE m.id = picked.id
    RETURNING m.id, m.kind, m.work_order_id, m.window_from, m.window_to, m.user_id
  )
  SELECT c.id, c.kind, c.work_order_id, c.window_from, c.window_to,
         coalesce(p.app_language, p.language),
         coalesce((SELECT jsonb_agg(jsonb_build_object('device_id', d.id, 'token', d.token) ORDER BY d.created_at)
                     FROM public.push_device d WHERE d.user_id = c.user_id AND d.deleted_at IS NULL), '[]'::jsonb)
    FROM claimed c JOIN public.profiles p ON p.id = c.user_id;
END
$$;
--> statement-breakpoint

-- The result per message: [{message_id, ok, error, tickets: [{device_id, ticket_id}],
-- unregistered: [device_id]}]. Sent: the tickets are kept for the receipts. Failed: tried again
-- after 1, 2, 5, 15, then every 60 minutes, for 24 hours. A device Expo no longer knows is
-- removed. A newer change of the same order waiting already replaces a failed message.
CREATE FUNCTION public.push_record(p_results jsonb, p_now timestamptz DEFAULT now()) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  r record;
  msg public.push_message;
BEGIN
  IF p_results IS NULL OR jsonb_typeof(p_results) <> 'array' THEN
    RAISE EXCEPTION 'Results must be an array' USING ERRCODE = '22023';
  END IF;
  FOR r IN SELECT * FROM jsonb_to_recordset(p_results)
             AS x(message_id uuid, ok boolean, error text, tickets jsonb, unregistered jsonb) LOOP
    SELECT * INTO msg FROM public.push_message m
     WHERE m.id = r.message_id AND m.status = 'sending' FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    IF jsonb_typeof(r.unregistered) = 'array' THEN
      DELETE FROM public.push_device d
       WHERE d.user_id = msg.user_id
         AND d.id::text IN (SELECT jsonb_array_elements_text(r.unregistered));
    END IF;
    IF coalesce(r.ok, false) THEN
      UPDATE public.push_message m SET status = 'sent', sent_at = p_now, last_error = NULL WHERE m.id = msg.id;
      IF jsonb_typeof(r.tickets) = 'array' THEN
        INSERT INTO public.push_ticket (tenant_id, message_id, device_id, ticket_id)
        SELECT msg.tenant_id, msg.id, t.device_id, t.ticket_id
          FROM jsonb_to_recordset(r.tickets) AS t(device_id uuid, ticket_id text)
         WHERE t.ticket_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.push_device d WHERE d.id = t.device_id AND d.user_id = msg.user_id)
        ON CONFLICT (ticket_id) DO NOTHING;
      END IF;
    ELSIF p_now >= msg.created_at + interval '24 hours' THEN
      UPDATE public.push_message m SET status = 'failed', last_error = left(r.error, 500) WHERE m.id = msg.id;
    ELSIF EXISTS (SELECT 1 FROM public.push_message o
                   WHERE o.user_id = msg.user_id AND o.work_order_id = msg.work_order_id
                     AND o.status = 'pending' AND o.id <> msg.id) THEN
      UPDATE public.push_message m SET status = 'skipped', last_error = 'replaced by a newer change' WHERE m.id = msg.id;
    ELSE
      UPDATE public.push_message m
         SET status = 'pending', last_error = left(r.error, 500),
             due_at = p_now + CASE msg.attempts WHEN 1 THEN interval '1 minute' WHEN 2 THEN interval '2 minutes'
                                                WHEN 3 THEN interval '5 minutes' WHEN 4 THEN interval '15 minutes'
                                                ELSE interval '60 minutes' END
       WHERE m.id = msg.id;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint

-- Receipts: Expo's tickets are checked after 15 minutes. Unchecked tickets older than a day and
-- finished messages older than 7 days are deleted on the way.
CREATE FUNCTION public.push_receipts_due(p_limit integer, p_now timestamptz DEFAULT now())
RETURNS TABLE (ticket_id text, device_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  DELETE FROM public.push_message m
   WHERE m.status IN ('sent', 'failed', 'skipped') AND m.created_at < p_now - interval '7 days';
  DELETE FROM public.push_ticket t WHERE t.created_at < p_now - interval '1 day';
  RETURN QUERY
  SELECT t.ticket_id, t.device_id FROM public.push_ticket t
   WHERE t.created_at <= p_now - interval '15 minutes'
   ORDER BY t.created_at
   LIMIT least(greatest(coalesce(p_limit, 300), 1), 1000);
END
$$;
--> statement-breakpoint

-- [{ticket_id, unregistered}]: a checked ticket is deleted; DeviceNotRegistered removes the device.
CREATE FUNCTION public.push_receipts_record(p_results jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  r record;
BEGIN
  IF p_results IS NULL OR jsonb_typeof(p_results) <> 'array' THEN
    RAISE EXCEPTION 'Results must be an array' USING ERRCODE = '22023';
  END IF;
  FOR r IN SELECT * FROM jsonb_to_recordset(p_results) AS x(ticket_id text, unregistered boolean) LOOP
    IF coalesce(r.unregistered, false) THEN
      DELETE FROM public.push_device d
       WHERE d.id IN (SELECT t.device_id FROM public.push_ticket t WHERE t.ticket_id = r.ticket_id);
    END IF;
    DELETE FROM public.push_ticket t WHERE t.ticket_id = r.ticket_id;
  END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.push_claim(integer, timestamptz), public.push_record(jsonb, timestamptz),
  public.push_receipts_due(integer, timestamptz), public.push_receipts_record(jsonb)
  FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.push_claim(integer, timestamptz), public.push_record(jsonb, timestamptz),
  public.push_receipts_due(integer, timestamptz), public.push_receipts_record(jsonb)
  TO service_role;
--> statement-breakpoint

-- 5. Devices. The signed-in staff member (two-factor login) registers this phone through the API;
--    a phone that changes hands moves to the new user, and a token is never kept twice. The
--    device's secret (only its SHA-256 here) removes it without a session, at sign-out offline.
CREATE FUNCTION public.register_push_device(p_installation text, p_token text, p_platform text,
  p_secret_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  me uuid := auth.uid();
  my_tenant uuid := app.tenant_id();
BEGIN
  IF me IS NULL OR my_tenant IS NULL OR app.staff_role() IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_installation IS NULL OR length(p_installation) NOT BETWEEN 1 AND 100
     OR p_token IS NULL OR length(p_token) > 200 OR p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$'
     OR p_platform IS NULL OR p_platform NOT IN ('android', 'ios')
     OR p_secret_hash IS NULL OR p_secret_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'The push token is not valid' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.push_device d
   WHERE (d.token = p_token OR d.installation_id = p_installation)
     AND NOT (d.user_id = me AND d.installation_id = p_installation);
  INSERT INTO public.push_device (tenant_id, user_id, installation_id, token, platform, secret_hash)
  VALUES (my_tenant, me, p_installation, p_token, p_platform, p_secret_hash)
  ON CONFLICT (installation_id) DO UPDATE
     SET token = excluded.token, platform = excluded.platform, secret_hash = excluded.secret_hash,
         deleted_at = NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.register_push_device(text, text, text, text) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.register_push_device(text, text, text, text) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.unregister_push_device(p_installation text, p_secret_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.push_device d
   WHERE d.installation_id = p_installation AND d.secret_hash = p_secret_hash;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.unregister_push_device(text, text) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.unregister_push_device(text, text) TO service_role;
--> statement-breakpoint

-- 6. pg_cron starts the sender through pg_net, with the function's URL from Vault
--    (pcp_push_function_url) and the jobs' shared secret (pcp_jobs_secret, migration 0033). Only
--    when there is something to do, so the function is not called every 30 seconds for nothing.
CREATE FUNCTION app.request_push_send(p_mode text) RETURNS bigint
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  url text;
  secret text;
  request_id bigint;
BEGIN
  IF p_mode = 'send' AND NOT EXISTS (
       SELECT 1 FROM public.push_message m
        WHERE (m.status = 'pending' AND m.due_at <= now())
           OR (m.status = 'sending' AND m.claimed_at <= now() - interval '5 minutes')) THEN
    RETURN NULL;
  END IF;
  IF p_mode = 'receipts' AND NOT EXISTS (
       SELECT 1 FROM public.push_ticket t WHERE t.created_at <= now() - interval '15 minutes')
     AND NOT EXISTS (
       SELECT 1 FROM public.push_message m
        WHERE m.status IN ('sent', 'failed', 'skipped') AND m.created_at < now() - interval '7 days') THEN
    RETURN NULL;
  END IF;
  IF p_mode NOT IN ('send', 'receipts') THEN
    RAISE EXCEPTION 'Unknown push mode: %', p_mode USING ERRCODE = '22023';
  END IF;
  IF to_regnamespace('net') IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
    EXECUTE 'SELECT (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = $1),
                    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = $2)'
      INTO url, secret USING 'pcp_push_function_url', 'pcp_jobs_secret';
  END IF;
  IF url IS NULL OR secret IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE 'SELECT net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 60000)'
    INTO request_id
    USING url, jsonb_build_object('mode', p_mode),
          jsonb_build_object('Content-Type', 'application/json', 'x-pcp-jobs-secret', secret);
  RETURN request_id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.request_push_send(text) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
    EXECUTE $s$SELECT cron.schedule('pcp-push-send', '30 seconds', 'SELECT app.request_push_send(''send'')')$s$;
    EXECUTE $s$SELECT cron.schedule('pcp-push-receipts', '*/15 * * * *', 'SELECT app.request_push_send(''receipts'')')$s$;
  END IF;
END
$$;
