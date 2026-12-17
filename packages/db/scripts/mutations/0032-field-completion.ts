import type { MutationSet } from "../mutate";

/**
 * Migration 0032, field app PR 4: urgent finding alerts (FA-32), the restricted recent visits
 * of a property, and the office's phone number as a tenant setting.
 */
const set: MutationSet = {
  migration: "0032_field_completion",
  tests: ["test/field-completion.test.ts"],
  mutations: [
    // Alerts: who reads and writes them.
    {
      name: "alert: every staff member reads them",
      search:
        "USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));",
      replace: "USING (tenant_id = (select app.tenant_id()));",
    },
    {
      name: "alert: any tenant reads them",
      search:
        "USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));",
      replace: "USING ((select app.staff_role()) in ('admin', 'dispatcher'));",
    },
    {
      name: "alert: users may write the table",
      search: "GRANT SELECT ON TABLE public.field_alert TO authenticated;",
      replace: "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.field_alert TO authenticated;",
    },
    // Alerts: when they are raised.
    {
      name: "alert: high issues raise one too",
      search: "NEW.urgency IS DISTINCT FROM 'urgent'",
      replace: "NEW.urgency NOT IN ('urgent', 'high')",
    },
    {
      name: "alert: the office raises them too",
      search: "\n     OR app.staff_role() IS DISTINCT FROM 'technician' OR auth.uid() IS NULL THEN",
      replace: "\n     OR auth.uid() IS NULL THEN",
    },
    {
      name: "alert: a new one every time the answer is saved",
      search: "  ON CONFLICT ON CONSTRAINT field_alert_answer_unique DO NOTHING\n",
      replace: "",
    },
    {
      name: "alert: not audited",
      search:
        "    PERFORM app.write_audit(NEW.tenant_id, 'field_alert', alert_id, 'insert', NULL,\n      jsonb_build_object('workOrderId', NEW.work_order_id, 'answerId', NEW.id, 'urgency', 'urgent'));\n",
      replace: "",
    },
    // The technician's call.
    {
      name: "call: any technician of the tenant",
      search:
        "  o public.work_order := app.open_assigned_order(p_id);\n  alert public.field_alert;",
      replace:
        "  o public.work_order := (SELECT w FROM public.work_order w WHERE w.id = p_id AND w.tenant_id = app.tenant_id());\n  alert public.field_alert;",
    },
    {
      name: "call: a second call overwrites the first",
      search:
        "  IF alert.called_office_at IS NOT NULL THEN\n    RETURN alert.called_office_at;\n  END IF;\n  UPDATE public.field_alert SET called_office_at",
      replace: "  UPDATE public.field_alert SET called_office_at",
    },
    {
      name: "call: a time from the future is kept",
      search: "called timestamptz := least(coalesce(p_called_at, now()), now());",
      replace: "called timestamptz := coalesce(p_called_at, now());",
    },
    {
      name: "call: not audited",
      search:
        "  PERFORM app.write_audit(o.tenant_id, 'field_alert', alert.id, 'update',\n    jsonb_build_object('calledOfficeAt', NULL), jsonb_build_object('calledOfficeAt', called));\n",
      replace: "",
    },
    // "Preuzeto".
    {
      name: "acknowledge: technicians too",
      search:
        "IF app.staff_role() IS NULL OR app.staff_role() NOT IN ('admin', 'dispatcher') OR app.tenant_id() IS NULL THEN",
      replace: "IF app.staff_role() IS NULL OR app.tenant_id() IS NULL THEN",
    },
    {
      name: "acknowledge: another tenant's alert",
      search:
        "   WHERE f.id = p_alert_id AND f.tenant_id = app.tenant_id() AND f.deleted_at IS NULL",
      replace: "   WHERE f.id = p_alert_id AND f.deleted_at IS NULL",
    },
    {
      name: "acknowledge: a second one overwrites the first",
      search:
        "  IF alert.acknowledged_at IS NOT NULL THEN\n    RETURN alert.acknowledged_at;\n  END IF;\n  UPDATE public.field_alert SET acknowledged_at",
      replace: "  UPDATE public.field_alert SET acknowledged_at",
    },
    // Recent visits.
    {
      name: "history: for anyone of the tenant",
      search:
        "  o public.work_order := app.open_assigned_order(p_id);\nBEGIN\n  IF o.id IS NULL THEN\n    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';\n  END IF;\n  RETURN coalesce((",
      replace:
        "  o public.work_order := (SELECT w FROM public.work_order w WHERE w.id = p_id AND w.tenant_id = app.tenant_id());\nBEGIN\n  IF o.id IS NULL THEN\n    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'P0002';\n  END IF;\n  RETURN coalesce((",
    },
    {
      name: "history: unpublished reports too",
      search:
        "           AND w.published_at IS NOT NULL\n           AND w.status IN ('reviewed', 'invoiced')\n           AND w.deleted_at IS NULL\n         ORDER BY",
      replace: "           AND w.deleted_at IS NULL\n         ORDER BY",
    },
    {
      name: "history: deleted orders too",
      search:
        "           AND w.status IN ('reviewed', 'invoiced')\n           AND w.deleted_at IS NULL\n         ORDER BY",
      replace: "           AND w.status IN ('reviewed', 'invoiced')\n         ORDER BY",
    },
    {
      name: "history: other properties too",
      search: "         WHERE w.property_id = o.property_id\n",
      replace: "         WHERE true\n",
    },
    {
      name: "history: 10 visits",
      search: "         LIMIT 3\n",
      replace: "         LIMIT 10\n",
    },
    {
      name: "history: the owner's note is included",
      search: "                 'completedAt', w.finished_at,\n",
      replace:
        "                 'completedAt', w.finished_at,\n                 'ownerNote', w.owner_note,\n",
    },
    // Phones.
    {
      name: "phone: dispatchers may set it",
      search:
        "  IF app.staff_role() IS DISTINCT FROM 'admin' OR app.tenant_id() IS NULL THEN\n    RAISE EXCEPTION 'Only an admin can change tenant settings' USING ERRCODE = '42501';\n  END IF;\n  IF p_kind",
      replace:
        "  IF app.staff_role() NOT IN ('admin', 'dispatcher') OR app.tenant_id() IS NULL THEN\n    RAISE EXCEPTION 'Only an admin can change tenant settings' USING ERRCODE = '42501';\n  END IF;\n  IF p_kind",
    },
    {
      name: "phone: any kind",
      search: "  IF p_kind IS DISTINCT FROM 'office' THEN",
      replace: "  IF p_kind IS NULL THEN",
    },
    {
      name: "phone: any text",
      search:
        "  IF phone IS NOT NULL AND (\n       phone !~ '^\\+?[0-9(][0-9 ()/-]*[0-9]$'\n       OR",
      replace: "  IF phone IS NOT NULL AND (\n       false\n       OR",
    },
    {
      name: "phone: replaces the other settings",
      search: "SET settings = settings || jsonb_build_object('phones', updated)",
      replace: "SET settings = jsonb_build_object('phones', updated)",
    },
    {
      name: "phone: not audited",
      search:
        "  PERFORM app.write_audit(app.tenant_id(), 'tenant', app.tenant_id(), 'update',\n    jsonb_build_object('phones', previous), jsonb_build_object('phones', updated));\n",
      replace: "",
    },
    {
      name: "phones: read by anyone of any tenant",
      search: "(SELECT t.settings -> 'phones' FROM public.tenant t WHERE t.id = app.tenant_id())",
      replace: "(SELECT t.settings -> 'phones' FROM public.tenant t ORDER BY t.id LIMIT 1)",
    },
  ],
};

export default set;
