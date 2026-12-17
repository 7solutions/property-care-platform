import type { MutationSet } from "../mutate";

/**
 * Migration 0033, scheduled jobs: job runs and who reads them, the environment marker, the jobs
 * (monthly visits with a suggested technician, Storage cleanup, Idempotency-Key expiry, quote
 * reminder states, end of contracts with their later draft visits cancelled) and the audit of
 * what they change.
 */
const set: MutationSet = {
  migration: "0033_scheduled_jobs",
  tests: ["test/scheduled-jobs.test.ts"],
  mutations: [
    // Job runs: who reads and writes them.
    {
      name: "runs: every staff member reads them",
      search:
        "USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) = 'admin');",
      replace:
        "USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) is not null);",
    },
    {
      name: "runs: admins of any tenant read them",
      search:
        "USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) = 'admin');",
      replace: "USING ((select app.staff_role()) = 'admin');",
    },
    {
      name: "runs: users may write them",
      search: "GRANT SELECT ON TABLE public.job_run TO authenticated, service_role;",
      replace:
        "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.job_run TO authenticated, service_role;",
    },
    {
      name: "runs: anyone may run a job",
      search:
        "  app.job_contract_end(uuid), app.run_job(public.job_name, timestamptz, uuid)\n  FROM public, anon, authenticated, service_role;",
      replace: "  app.job_contract_end(uuid)\n  FROM public, anon, authenticated, service_role;",
    },
    // Overlapping runs.
    {
      name: "overlap: a running run does not make another skip",
      search:
        "  IF EXISTS (SELECT 1 FROM public.job_run r WHERE r.tenant_id = p_tenant AND r.job = p_job AND r.status = 'running') THEN",
      replace: "  IF false THEN",
    },
    {
      name: "overlap: a run left running is never abandoned",
      search: "     AND r.started_at < clock_timestamp() - interval '1 hour';",
      replace: "     AND false;",
    },
    {
      name: "failure: one tenant's failure stops the job",
      search:
        "    EXCEPTION WHEN OTHERS THEN\n      PERFORM app.job_failed(p_job, t.id, period, SQLERRM);\n      summary := summary || jsonb_build_object(t.id::text, 'failed');\n",
      replace: "",
    },
    // The environment marker.
    {
      name: "environment: users may read it",
      search:
        "REVOKE ALL ON FUNCTION app.environment() FROM public, anon, authenticated, service_role;",
      replace:
        "REVOKE ALL ON FUNCTION app.environment() FROM public, anon, service_role;\nGRANT EXECUTE ON FUNCTION app.environment() TO authenticated;",
    },
    {
      name: "environment: more than one row",
      search: "CREATE UNIQUE INDEX deployment_one_row ON app.deployment ((true));",
      replace: "",
    },
    {
      name: "cleanup: short ages accepted everywhere",
      search: "  IF app.environment() <> 'development' THEN",
      replace: "  IF false THEN",
    },
    // Audit.
    {
      name: "audit: the job is not recorded",
      search: "    nullif(current_setting('app.job', true), '')\n",
      replace: "    NULL\n",
    },
    {
      name: "audit: quote reminder states not audited",
      search: "'withdraw_reason', 'deleted_at', 'owner_reminder_at', 'dispatcher_alert_at');",
      replace: "'withdraw_reason', 'deleted_at');",
    },
    // Monthly visits.
    {
      name: "visits: contracts ending in the month get all their visits",
      search:
        "     AND (c.end_date IS NULL OR app.visit_date(NULL, month_start, n.number, c.visits_per_month) <= c.end_date)\n",
      replace: "",
    },
    {
      name: "visits: the suggestion is assigned",
      search:
        "    (tenant_id, property_id, type, origin, contract_id, visit_month, visit_number, checklist_template_id,\n     suggested_technician_id)",
      replace:
        "    (tenant_id, property_id, type, origin, contract_id, visit_month, visit_number, checklist_template_id,\n     technician_id)",
    },
    {
      name: "visits: removed technicians are suggested",
      search: "                 AND pr.role = 'technician' AND pr.deleted_at IS NULL\n",
      replace: "                 AND pr.role = 'technician'\n",
    },
    {
      name: "visits: cancelled visits count for the suggestion",
      search:
        "           WHERE w.property_id = c.property_id AND w.type = 'visit' AND w.status <> 'cancelled'",
      replace: "           WHERE w.property_id = c.property_id AND w.type = 'visit'",
    },
    {
      name: "visits: the oldest visit's technician is suggested",
      search: "           ORDER BY w.window_from DESC NULLS LAST, w.created_at DESC",
      replace: "           ORDER BY w.window_from ASC NULLS LAST, w.created_at",
    },
    {
      name: "visits: generated before the 20th",
      search: "  IF extract(day FROM local_now) < 20 THEN",
      replace: "  IF false THEN",
    },
    {
      name: "suggestion: anyone may be suggested",
      search:
        "          AND p.role = 'technician' AND p.deleted_at IS NULL) THEN\n    RAISE EXCEPTION 'The suggested technician",
      replace: "          ) THEN\n    RAISE EXCEPTION 'The suggested technician",
    },
    // End of contracts.
    {
      name: "contract end: every change to an ended contract let through",
      search:
        "       AND (to_jsonb(NEW) - 'status' - 'updated_at') = (to_jsonb(OLD) - 'status' - 'updated_at') THEN\n      RETURN NEW;",
      replace: "       THEN\n      RETURN NEW;",
    },
    {
      name: "contract end: the job ends contracts ending today",
      search:
        "   WHERE c.tenant_id = p_tenant AND c.status = 'active' AND c.deleted_at IS NULL AND c.end_date < today;",
      replace:
        "   WHERE c.tenant_id = p_tenant AND c.status = 'active' AND c.deleted_at IS NULL AND c.end_date <= today;",
    },
    {
      name: "contract end: assigned drafts are cancelled too",
      search:
        "   WHERE w.contract_id = NEW.id AND w.type = 'visit' AND w.status = 'draft'\n     AND w.technician_id IS NULL AND w.deleted_at IS NULL",
      replace:
        "   WHERE w.contract_id = NEW.id AND w.type = 'visit' AND w.status IN ('draft', 'scheduled')\n     AND w.deleted_at IS NULL",
    },
    {
      name: "contract end: visits on the end date are cancelled",
      search:
        "     AND app.visit_date(w.window_from, w.visit_month, w.visit_number, NEW.visits_per_month) > NEW.end_date;\n  RETURN NULL;",
      replace:
        "     AND app.visit_date(w.window_from, w.visit_month, w.visit_number, NEW.visits_per_month) >= NEW.end_date;\n  RETURN NULL;",
    },
    {
      name: "contract end: a manual end cancels nothing",
      search:
        "CREATE TRIGGER cancel_visits_after_contract_end AFTER UPDATE OF status, end_date ON public.contract",
      replace:
        "CREATE TRIGGER cancel_visits_after_contract_end AFTER UPDATE OF status ON public.contract",
    },
    // public.visits_after_contract_end() runs as the caller: its office and tenant checks repeat
    // the policies of work_order and contract (defence in depth). Removing either changes
    // nothing a test can see, so they are not mutated here; the policies have their own sets.
    // Quote reminders.
    {
      name: "quotes: the reminder is due 48 hours before",
      search:
        "q.owner_reminder_at IS NULL AND p_now >= q.deadline_at - interval '24 hours' AS remind",
      replace:
        "q.owner_reminder_at IS NULL AND p_now >= q.deadline_at - interval '48 hours' AS remind",
    },
    {
      name: "quotes: a reminder is recorded again on every run",
      search:
        "           q.owner_reminder_at IS NULL AND p_now >= q.deadline_at - interval '24 hours' AS remind,",
      replace: "           p_now >= q.deadline_at - interval '24 hours' AS remind,",
    },
    {
      name: "quotes: withdrawn quotes are reminded too",
      search: "     WHERE q.tenant_id = p_tenant AND q.status = 'sent' AND q.deleted_at IS NULL",
      replace:
        "     WHERE q.tenant_id = p_tenant AND q.status IN ('sent', 'withdrawn') AND q.deleted_at IS NULL",
    },
    // Idempotency keys and old runs.
    {
      name: "expiry: keys deleted a day early",
      search:
        "  DELETE FROM public.api_idempotency i WHERE i.tenant_id = p_tenant AND i.expires_at <= p_now;",
      replace:
        "  DELETE FROM public.api_idempotency i WHERE i.tenant_id = p_tenant AND i.expires_at <= p_now + interval '2 days';",
    },
    {
      name: "expiry: every tenant's keys deleted",
      search:
        "  DELETE FROM public.api_idempotency i WHERE i.tenant_id = p_tenant AND i.expires_at <= p_now;",
      replace: "  DELETE FROM public.api_idempotency i WHERE i.expires_at <= p_now;",
    },
    {
      name: "expiry: runs kept only 30 days",
      search: "AND r.started_at < p_now - interval '90 days';",
      replace: "AND r.started_at < p_now - interval '30 days';",
    },
    // Storage cleanup.
    {
      name: "cleanup: objects with a live photo are removed",
      search:
        "         AND NOT EXISTS (SELECT 1 FROM public.photo p\n                          WHERE o.bucket_id = 'property-photos' AND p.storage_path = o.name)\n",
      replace: "",
    },
    {
      name: "cleanup: approval evidence is removed",
      search:
        "         AND NOT EXISTS (SELECT 1 FROM public.approval_evidence e\n                          WHERE o.bucket_id = 'approval-evidence' AND e.storage_path = o.name)\n",
      replace: "",
    },
    {
      name: "cleanup: other tenants' objects are listed",
      search: "         AND left(o.name, length(prefix)) = prefix\n",
      replace: "",
    },
    {
      name: "cleanup: new uploads are removed",
      search: "         AND o.created_at < now() - orphan_age\n",
      replace: "",
    },
    {
      name: "cleanup: removed photos at once",
      search: "       WHERE p.tenant_id = run_tenant AND p.deleted_at < now() - deleted_age",
      replace: "       WHERE p.tenant_id = run_tenant AND p.deleted_at IS NOT NULL",
    },
    {
      name: "cleanup: removed photos listed again",
      search: "         AND p.storage_removed_at IS NULL\n    ) x",
      replace: "\n    ) x",
    },
    {
      name: "cleanup: any run lists candidates",
      search:
        "   WHERE r.id = p_run AND r.job = 'storage_cleanup' AND r.status = 'running';\n  IF run_tenant IS NULL THEN",
      replace: "   WHERE r.id = p_run;\n  IF run_tenant IS NULL THEN",
    },
    {
      name: "cleanup: a failed removal is recorded as succeeded",
      search: "    nullif(left(p_error, 1000), ''));",
      replace: "    NULL);",
    },
    {
      name: "cleanup: users may call the Edge Function's steps",
      search: "  public.storage_cleanup_finish(uuid, text[], jsonb, text)\n  TO service_role;",
      replace:
        "  public.storage_cleanup_finish(uuid, text[], jsonb, text)\n  TO service_role, authenticated;",
    },
  ],
};

export default set;
