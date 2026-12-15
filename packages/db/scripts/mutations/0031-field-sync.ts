import type { MutationSet } from "../mutate";

/**
 * Migration 0031, field app PR 3a: the Idempotency-Key store, removing a photo before submit,
 * removed photos no longer counting, and the technician's cancelled orders. 0031 also replaces
 * submit_work_order (0030), so the mutations of the 0029/0030 rules (meter photos, a repeated
 * submit after auto-publishing) live here now, on the definition that is in force.
 */
const set: MutationSet = {
  migration: "0031_field_sync",
  tests: ["test/field-sync.test.ts", "test/reports.test.ts"],
  mutations: [
    // The Idempotency-Key store.
    {
      name: "store: a key is found for every user of the tenant",
      search: "WHERE i.user_id = auth.uid() AND i.tenant_id = app.tenant_id() AND i.key = p_key",
      replace: "WHERE i.tenant_id = app.tenant_id() AND i.key = p_key",
    },
    {
      name: "store: an expired answer is still given back",
      search: "       AND i.expires_at > now() AND i.deleted_at IS NULL;",
      replace: "       AND i.deleted_at IS NULL;",
    },
    {
      name: "store: a later answer overwrites the first",
      search: "\n    WHERE i.expires_at <= now() OR i.deleted_at IS NOT NULL;",
      replace: ";",
    },
    {
      name: "store: any signed-in user may use it",
      search: "IF auth.uid() IS NULL OR app.tenant_id() IS NULL OR app.staff_role() IS NULL THEN",
      replace: "IF auth.uid() IS NULL OR app.tenant_id() IS NULL THEN",
    },
    {
      name: "store: refusals and errors are stored too",
      search: 'CHECK ("api_idempotency"."status" between 200 and 299)',
      replace: 'CHECK ("api_idempotency"."status" between 200 and 599)',
    },
    {
      name: "store: kept 7 days",
      search: "DEFAULT now() + interval '30 days' NOT NULL",
      replace: "DEFAULT now() + interval '7 days' NOT NULL",
    },
    {
      name: "store: users may write the table",
      search: "GRANT SELECT ON TABLE public.api_idempotency TO authenticated;",
      replace:
        "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.api_idempotency TO authenticated;",
    },
    {
      name: "store: users read everyone's rows",
      search: "USING (tenant_id = (select app.tenant_id()) and user_id = (select auth.uid()));",
      replace: "USING (tenant_id = (select app.tenant_id()));",
    },
    // Removing a photo.
    {
      name: "photo: removed after submit too",
      search:
        "  ph public.photo;\nBEGIN\n  IF o.status <> 'in_progress' THEN\n    RAISE EXCEPTION 'The work order is not in progress' USING ERRCODE = '55000';\n  END IF;\n",
      replace: "  ph public.photo;\nBEGIN\n",
    },
    {
      name: "photo: a technician removes anyone's photo",
      search:
        "  IF app.staff_role() = 'technician' AND ph.uploaded_by IS DISTINCT FROM auth.uid() THEN",
      replace: "  IF false THEN",
    },
    {
      name: "photo: the reading keeps the removed photo",
      search:
        "  UPDATE public.meter_reading SET photo_id = NULL WHERE work_order_id = o.id AND photo_id = ph.id;\n",
      replace: "",
    },
    {
      name: "photo: audited as a change, not a removal",
      search: "o.tenant_id, 'photo', ph.id, 'delete',",
      replace: "o.tenant_id, 'photo', ph.id, 'update',",
    },
    {
      name: "photo: a repeated removal is audited again",
      search: "  IF ph.deleted_at IS NOT NULL THEN\n    RETURN 'removed';\n  END IF;\n",
      replace: "",
    },
    {
      name: "photo: a photo of another order is removed",
      search: "WHERE p.id = p_photo_id AND p.work_order_id = o.id FOR UPDATE;",
      replace: "WHERE p.id = p_photo_id FOR UPDATE;",
    },
    {
      name: "photo: technicians keep the outright delete",
      search:
        "ALTER POLICY \"photo_delete\" ON \"photo\" TO authenticated USING (tenant_id = (select app.tenant_id()) and (select app.staff_role()) in ('admin', 'dispatcher'));",
      replace:
        "ALTER POLICY \"photo_delete\" ON \"photo\" TO authenticated USING (tenant_id = (select app.tenant_id()) and ((select app.staff_role()) in ('admin', 'dispatcher') or (work_order_id is not null and app.is_assigned_work_order(work_order_id))));",
    },
    {
      name: "photo: a removed photo of an item still counts on submit",
      search:
        "AND NOT EXISTS (SELECT 1 FROM public.photo p WHERE p.answer_id = a.id AND p.deleted_at IS NULL);",
      replace: "AND NOT EXISTS (SELECT 1 FROM public.photo p WHERE p.answer_id = a.id);",
    },
    {
      name: "photo: owners count removed photos",
      search: "WHERE p.work_order_id = w.id AND p.deleted_at IS NULL) AS photo_count",
      replace: "WHERE p.work_order_id = w.id) AS photo_count",
    },
    // Cancelled orders.
    {
      name: "cancelled: other technicians' orders are named",
      search: "       AND w.technician_id = auth.uid()\n       AND w.status = 'cancelled'",
      replace: "       AND w.status = 'cancelled'",
    },
    {
      name: "cancelled: open orders are named too",
      search: "       AND w.status = 'cancelled'\n",
      replace: "       AND w.status IN ('cancelled', 'scheduled')\n",
    },
    {
      name: "cancelled: deleted orders are named",
      search: "       AND w.status = 'cancelled'\n       AND w.deleted_at IS NULL;",
      replace: "       AND w.status = 'cancelled';",
    },
    {
      name: "cancelled: without two-factor login",
      search:
        "       AND app.technician_access_enabled() AND app.staff_role() = 'technician'\n       AND w.technician_id = auth.uid()\n       AND w.status = 'cancelled'",
      replace: "       AND w.technician_id = auth.uid()\n       AND w.status = 'cancelled'",
    },
    {
      name: "cancelled: no limit on the ids",
      search: "IF coalesce(cardinality(p_ids), 0) > 200 THEN",
      replace: "IF coalesce(cardinality(p_ids), 0) > 100000 THEN",
    },
    // submit_work_order as in 0029/0030 (meter photos, repeated submit after publishing).
    {
      name: "submit: missing meter photos do not stop it",
      search:
        "IF missing IS NOT NULL OR missing_photos IS NOT NULL OR missing_meter_photos IS NOT NULL THEN",
      replace: "IF missing IS NOT NULL OR missing_photos IS NOT NULL THEN",
    },
    {
      name: "submit: a removed meter photo counts",
      search: "WHERE p.id = r.photo_id AND p.work_order_id = o.id AND p.deleted_at IS NULL",
      replace: "WHERE p.id = r.photo_id AND p.work_order_id = o.id",
    },
    {
      name: "submit: a removed reading still needs a photo",
      search: "WHERE r.work_order_id = o.id AND r.deleted_at IS NULL\n",
      replace: "WHERE r.work_order_id = o.id\n",
    },
    {
      name: "submit: the list leaves out the meter photos",
      search: ",\n        'missingMeterPhotos', coalesce(missing_meter_photos, '[]')",
      replace: "",
    },
    {
      name: "submit: repeated after publishing, not found again",
      search:
        "  IF FOUND THEN\n    RETURN o.status::text;\n  END IF;\n  o := app.report_order(p_id);",
      replace: "  o := app.report_order(p_id);",
    },
    {
      name: "submit: any technician gets the state of a published order",
      search: "     AND w.technician_id = auth.uid();",
      replace: ";",
    },
  ],
};

export default set;
