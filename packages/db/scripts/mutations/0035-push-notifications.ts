import type { MutationSet } from "../mutate";

/**
 * Migration 0035, push notifications: the outbox written by the work order trigger (what the
 * technician sees, merged for 20 seconds), the sender's service-role functions (claim, results,
 * retries, receipts) and the devices (registered by the signed-in staff member, removed with the
 * device's secret). Not here: app.request_push_send, which only acts with pg_net and Vault
 * (checked by the end-to-end run on dev).
 */
const set: MutationSet = {
  migration: "0035_push_notifications",
  tests: ["test/push.test.ts", "test/privileges.test.ts"],
  mutations: [
    // Grants.
    {
      name: "grants: users may read the push tables",
      search:
        "GRANT SELECT ON TABLE public.push_device, public.push_message, public.push_ticket TO service_role;",
      replace:
        "GRANT SELECT ON TABLE public.push_device, public.push_message, public.push_ticket TO service_role, authenticated;",
    },
    {
      name: "grants: users may run the sender's steps",
      search:
        "  public.push_receipts_due(integer, timestamptz), public.push_receipts_record(jsonb)\n  TO service_role;",
      replace:
        "  public.push_receipts_due(integer, timestamptz), public.push_receipts_record(jsonb)\n  TO service_role, authenticated;",
    },
    {
      name: "grants: the service role may register devices for anyone",
      search:
        "GRANT EXECUTE ON FUNCTION public.register_push_device(text, text, text, text) TO authenticated;",
      replace:
        "GRANT EXECUTE ON FUNCTION public.register_push_device(text, text, text, text) TO authenticated, service_role;",
    },
    {
      name: "grants: users may remove devices by secret",
      search:
        "GRANT EXECUTE ON FUNCTION public.unregister_push_device(text, text) TO service_role;",
      replace:
        "GRANT EXECUTE ON FUNCTION public.unregister_push_device(text, text) TO service_role, authenticated;",
    },
    // Merging while a message waits.
    {
      name: "merge: a waiting 'assigned' taken away is still sent",
      search: "  ELSIF waiting.kind = 'assigned' AND p_kind IN ('unassigned', 'cancelled') THEN",
      replace: "  ELSIF false THEN",
    },
    {
      name: "merge: a new window turns 'assigned' into 'rescheduled'",
      search:
        "SET kind = CASE WHEN waiting.kind = 'assigned' AND p_kind = 'rescheduled' THEN 'assigned'::public.push_kind ELSE p_kind END,",
      replace: "SET kind = p_kind,",
    },
    {
      name: "merge: the window of a waiting message is not updated",
      search:
        "           window_from = p_from, window_to = p_to, due_at = now() + interval '20 seconds'",
      replace: "           due_at = now() + interval '20 seconds'",
    },
    {
      name: "merge: a newer change does not wait 20 seconds again",
      search:
        "           window_from = p_from, window_to = p_to, due_at = now() + interval '20 seconds'",
      replace: "           window_from = p_from, window_to = p_to",
    },
    {
      name: "merge: a new message is due at once",
      search:
        "    VALUES (p_tenant, p_user, p_order, p_kind, p_from, p_to, now() + interval '20 seconds');",
      replace: "    VALUES (p_tenant, p_user, p_order, p_kind, p_from, p_to, now());",
    },
    {
      name: "merge: a message already sent is changed",
      search:
        "   WHERE m.user_id = p_user AND m.work_order_id = p_order AND m.status = 'pending'\n     FOR UPDATE;",
      replace:
        "   WHERE m.user_id = p_user AND m.work_order_id = p_order\n   ORDER BY m.created_at DESC LIMIT 1\n     FOR UPDATE;",
    },
    // What the technician sees.
    {
      name: "trigger: an order in progress does not count",
      search:
        "    old_open := OLD.technician_id IS NOT NULL AND OLD.deleted_at IS NULL\n                AND OLD.status IN ('scheduled', 'in_progress');",
      replace:
        "    old_open := OLD.technician_id IS NOT NULL AND OLD.deleted_at IS NULL\n                AND OLD.status IN ('scheduled');",
    },
    {
      name: "trigger: a removed order still counts",
      search:
        "  new_open := NEW.technician_id IS NOT NULL AND NEW.deleted_at IS NULL\n              AND NEW.status IN ('scheduled', 'in_progress');",
      replace:
        "  new_open := NEW.technician_id IS NOT NULL\n              AND NEW.status IN ('scheduled', 'in_progress');",
    },
    {
      name: "trigger: a draft with a technician counts",
      search:
        "  new_open := NEW.technician_id IS NOT NULL AND NEW.deleted_at IS NULL\n              AND NEW.status IN ('scheduled', 'in_progress');",
      replace:
        "  new_open := NEW.technician_id IS NOT NULL AND NEW.deleted_at IS NULL\n              AND NEW.status IN ('draft', 'scheduled', 'in_progress');",
    },
    {
      name: "trigger: the technician's own finish says 'unassigned'",
      search:
        "    IF NEW.technician_id = OLD.technician_id AND NEW.deleted_at IS NULL AND NEW.status = 'completed' THEN",
      replace: "    IF false THEN",
    },
    {
      name: "trigger: a cancelled order says 'unassigned'",
      search:
        "    ELSIF NEW.technician_id = OLD.technician_id AND NEW.deleted_at IS NULL AND NEW.status = 'cancelled' THEN",
      replace: "    ELSIF false THEN",
    },
    {
      name: "trigger: the old technician is not told",
      search:
        "      PERFORM app.queue_push(OLD.tenant_id, OLD.technician_id, NEW.id, 'unassigned', OLD.window_from, OLD.window_to);",
      replace: "      NULL;",
    },
    {
      name: "trigger: the new technician is not told",
      search:
        "    PERFORM app.queue_push(NEW.tenant_id, NEW.technician_id, NEW.id, 'assigned', NEW.window_from, NEW.window_to);",
      replace: "    NULL;",
    },
    {
      name: "trigger: a new window is not told",
      search:
        "    PERFORM app.queue_push(NEW.tenant_id, NEW.technician_id, NEW.id, 'rescheduled', NEW.window_from, NEW.window_to);",
      replace: "    NULL;",
    },
    {
      name: "trigger: an unchanged window is told as 'rescheduled'",
      search:
        "  ELSIF new_open AND (NEW.window_from IS DISTINCT FROM OLD.window_from OR NEW.window_to IS DISTINCT FROM OLD.window_to) THEN",
      replace: "  ELSIF new_open THEN",
    },
    {
      name: "trigger: missing",
      search:
        "CREATE TRIGGER work_order_push AFTER INSERT OR UPDATE OF technician_id, status, window_from, window_to, deleted_at\n  ON public.work_order FOR EACH ROW EXECUTE FUNCTION app.work_order_push();",
      replace: "SELECT 1;",
    },
    // Claim.
    {
      name: "claim: notifications off are sent anyway",
      search:
        "        WHERE p.id = m.user_id AND p.deleted_at IS NULL AND p.push_enabled AND p.role IS NOT NULL",
      replace: "        WHERE p.id = m.user_id AND p.deleted_at IS NULL AND p.role IS NOT NULL",
    },
    {
      name: "claim: a removed user is sent to",
      search:
        "        WHERE p.id = m.user_id AND p.deleted_at IS NULL AND p.push_enabled AND p.role IS NOT NULL",
      replace: "        WHERE p.id = m.user_id AND p.push_enabled AND p.role IS NOT NULL",
    },
    {
      name: "claim: a user without a device is claimed",
      search:
        "          AND EXISTS (SELECT 1 FROM public.push_device d WHERE d.user_id = p.id AND d.deleted_at IS NULL));",
      replace: ");",
    },
    {
      name: "claim: the 20 seconds are not waited for",
      search: "     WHERE (m.status = 'pending' AND m.due_at <= p_now)\n        OR",
      replace: "     WHERE (m.status = 'pending')\n        OR",
    },
    {
      name: "claim: a stuck claim is never claimed again",
      search:
        "        OR (m.status = 'sending' AND m.claimed_at <= p_now - interval '5 minutes')\n     ORDER BY",
      replace: "     ORDER BY",
    },
    {
      name: "claim: a claim is taken again at once",
      search:
        "        OR (m.status = 'sending' AND m.claimed_at <= p_now - interval '5 minutes')\n     ORDER BY",
      replace: "        OR (m.status = 'sending')\n     ORDER BY",
    },
    {
      name: "claim: the app language is ignored",
      search: "         coalesce(p.app_language, p.language),",
      replace: "         p.language,",
    },
    {
      name: "claim: every user's devices",
      search:
        "                     FROM public.push_device d WHERE d.user_id = c.user_id AND d.deleted_at IS NULL), '[]'::jsonb)",
      replace:
        "                     FROM public.push_device d WHERE d.deleted_at IS NULL), '[]'::jsonb)",
    },
    {
      name: "claim: attempts are not counted",
      search: "       SET status = 'sending', claimed_at = p_now, attempts = m.attempts + 1",
      replace: "       SET status = 'sending', claimed_at = p_now",
    },
    // Results.
    {
      name: "results: a sent message stays 'sending'",
      search:
        "      UPDATE public.push_message m SET status = 'sent', sent_at = p_now, last_error = NULL WHERE m.id = msg.id;",
      replace: "      NULL;",
    },
    {
      name: "results: tickets are not kept",
      search:
        "        INSERT INTO public.push_ticket (tenant_id, message_id, device_id, ticket_id)\n        SELECT msg.tenant_id, msg.id, t.device_id, t.ticket_id",
      replace:
        "        INSERT INTO public.push_ticket (tenant_id, message_id, device_id, ticket_id)\n        SELECT msg.tenant_id, msg.id, t.device_id, t.ticket_id WHERE false AND",
    },
    {
      name: "results: never given up",
      search: "    ELSIF p_now >= msg.created_at + interval '24 hours' THEN",
      replace: "    ELSIF false THEN",
    },
    {
      name: "results: given up after an hour",
      search: "    ELSIF p_now >= msg.created_at + interval '24 hours' THEN",
      replace: "    ELSIF p_now >= msg.created_at + interval '1 hour' THEN",
    },
    {
      name: "results: retried at once",
      search: "             due_at = p_now + CASE msg.attempts WHEN 1 THEN interval '1 minute'",
      replace: "             due_at = p_now + CASE msg.attempts WHEN 1 THEN interval '0 minutes'",
    },
    {
      name: "results: no longer waits 60 minutes after the fifth attempt",
      search: "                                                ELSE interval '60 minutes' END",
      replace: "                                                ELSE interval '15 minutes' END",
    },
    {
      name: "results: a device Expo no longer knows stays",
      search:
        "    IF jsonb_typeof(r.unregistered) = 'array' THEN\n      DELETE FROM public.push_device d",
      replace: "    IF false THEN\n      DELETE FROM public.push_device d",
    },
    // Receipts.
    {
      name: "receipts: due at once",
      search: "   WHERE t.created_at <= p_now - interval '15 minutes'",
      replace: "   WHERE true",
    },
    {
      name: "receipts: old messages are kept",
      search:
        "   WHERE m.status IN ('sent', 'failed', 'skipped') AND m.created_at < p_now - interval '7 days';",
      replace: "   WHERE false;",
    },
    {
      name: "receipts: DeviceNotRegistered keeps the device",
      search: "    IF coalesce(r.unregistered, false) THEN",
      replace: "    IF false THEN",
    },
    {
      name: "receipts: a checked ticket is kept",
      search: "    DELETE FROM public.push_ticket t WHERE t.ticket_id = r.ticket_id;",
      replace: "    NULL;",
    },
    // Devices.
    {
      name: "devices: staff without two-factor login may register",
      search: "  IF me IS NULL OR my_tenant IS NULL OR app.staff_role() IS NULL THEN",
      replace: "  IF me IS NULL OR my_tenant IS NULL THEN",
    },
    {
      name: "devices: any token",
      search:
        "     OR p_token IS NULL OR length(p_token) > 200 OR p_token !~ '^Expo(nent)?PushToken\\[[A-Za-z0-9_-]+\\]$'",
      replace: "     OR p_token IS NULL",
    },
    {
      name: "devices: any platform",
      search: "     OR p_platform IS NULL OR p_platform NOT IN ('android', 'ios')",
      replace: "     OR p_platform IS NULL",
    },
    {
      name: "devices: any secret hash",
      search: "     OR p_secret_hash IS NULL OR p_secret_hash !~ '^[0-9a-f]{64}$' THEN",
      replace: "     OR p_secret_hash IS NULL THEN",
    },
    {
      name: "devices: a phone that changes hands keeps the old user",
      search:
        "   WHERE (d.token = p_token OR d.installation_id = p_installation)\n     AND NOT (d.user_id = me AND d.installation_id = p_installation);",
      replace:
        "   WHERE d.token = p_token AND d.user_id = me\n     AND NOT (d.user_id = me AND d.installation_id = p_installation);",
    },
    {
      name: "devices: the token is not updated",
      search: "     SET token = excluded.token, platform = excluded.platform,",
      replace: "     SET platform = excluded.platform,",
    },
    {
      name: "devices: removed without the secret",
      search: "   WHERE d.installation_id = p_installation AND d.secret_hash = p_secret_hash;",
      replace: "   WHERE d.installation_id = p_installation;",
    },
  ],
};

export default set;
