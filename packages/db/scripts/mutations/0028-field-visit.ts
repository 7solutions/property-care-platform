import type { MutationSet } from "../mutate";

/**
 * Migration 0028: photo position, a photo's answer by item and room, each meter's last two
 * readings for the open order's technician, and the exact meter warning.
 */
const set: MutationSet = {
  migration: "0028_field_app_visit",
  tests: ["test/field-visit.test.ts", "test/privileges.test.ts", "test/reports.test.ts"],
  mutations: [
    {
      name: "position pair not checked",
      search: `CHECK (("photo"."latitude" is null) = ("photo"."longitude" is null) and `,
      replace: `CHECK (`,
    },
    {
      name: "latitude range not checked",
      search: `"photo"."latitude" between -90 and 90 and `,
      replace: "",
    },
    {
      name: "warning divides again (rounded boundary)",
      search: "use_now * span_prev > 3 * use_prev * span_now",
      replace: "use_now / span_now > 3 * (use_prev / span_prev)",
    },
    {
      name: "warning: at least three times",
      search: "use_now * span_prev > 3 * use_prev * span_now",
      replace: "use_now * span_prev >= 3 * use_prev * span_now",
    },
    {
      name: "photo answer: any item",
      search:
        "  IF item IS NULL THEN\n    RAISE EXCEPTION 'The item is not on this work order''s checklist' USING ERRCODE = '23514';\n  END IF;\n  IF coalesce((item ->> 'perRoom')::boolean, false) THEN\n    IF p_room_id IS NULL",
      replace: "  IF coalesce((item ->> 'perRoom')::boolean, true) THEN\n    IF p_room_id IS NULL",
    },
    {
      name: "photo answer: room of any property",
      search:
        "     WHERE r.id = p_room_id AND r.property_id = o.property_id AND r.deleted_at IS NULL\n",
      replace: "     WHERE r.id = p_room_id AND r.deleted_at IS NULL\n",
    },
    {
      name: "photo answer: removed rooms count",
      search:
        "     WHERE r.id = p_room_id AND r.property_id = o.property_id AND r.deleted_at IS NULL\n",
      replace: "     WHERE r.id = p_room_id AND r.property_id = o.property_id\n",
    },
    {
      name: "photo answer: room ignored for per-room items",
      search:
        "    IF p_room_id IS NULL THEN\n      RAISE EXCEPTION 'This checklist item is answered per room'",
      replace:
        "    IF false THEN\n      RAISE EXCEPTION 'This checklist item is answered per room'",
    },
    {
      name: "photo answer: unsaved answer passes",
      search:
        "  IF found_answer IS NULL THEN\n    RAISE EXCEPTION 'Answer the item before adding its photo' USING ERRCODE = '55000';\n  END IF;\n",
      replace: "",
    },
    {
      name: "photo answer: definer bypasses RLS",
      search: "RETURNS uuid\nLANGUAGE plpgsql STABLE SECURITY INVOKER",
      replace: "RETURNS uuid\nLANGUAGE plpgsql STABLE SECURITY DEFINER",
    },
    {
      name: "history: any order of the tenant",
      search: "FROM app.open_assigned_order(p_id) w WHERE w.id IS NOT NULL",
      replace: "FROM public.work_order w WHERE w.id = p_id AND w.tenant_id = app.tenant_id()",
    },
    {
      name: "history: three readings",
      search: "WHERE ranked.n <= 2",
      replace: "WHERE ranked.n <= 3",
    },
    {
      name: "history: own order's readings included",
      search: "AND r.deleted_at IS NULL AND r.work_order_id <> o.id",
      replace: "AND r.deleted_at IS NULL",
    },
    {
      name: "history: removed readings included",
      search: "AND r.deleted_at IS NULL AND r.work_order_id <> o.id",
      replace: "AND r.work_order_id <> o.id",
    },
    {
      name: "history: other tenant's readings",
      search:
        "ON r.meter_id = m.id AND r.tenant_id = o.tenant_id AND r.property_id = o.property_id",
      replace: "ON r.meter_id = m.id",
    },
    {
      name: "history: inactive meters",
      search: "       AND m.active AND m.deleted_at IS NULL\n",
      replace: "       AND m.deleted_at IS NULL\n",
    },
    {
      name: "history: removed meters",
      search: "       AND m.active AND m.deleted_at IS NULL\n",
      replace: "       AND m.active\n",
    },
    {
      name: "functions granted to anon",
      search:
        "GRANT EXECUTE ON FUNCTION public.work_order_photo_answer(uuid, uuid, uuid), public.work_order_meter_history(uuid) TO authenticated;",
      replace:
        "GRANT EXECUTE ON FUNCTION public.work_order_photo_answer(uuid, uuid, uuid), public.work_order_meter_history(uuid) TO authenticated, anon;",
    },
  ],
};

export default set;
