import type { MutationSet } from "../mutate";

/**
 * Migrations 0029 and 0030: submit_work_order refuses a meter reading without its photo (FA-26),
 * and answers a technician's repeated submit after auto-publishing with the state. 0030 replaces
 * the function of 0029, so the mutations go into 0030, the definition that is in force.
 */
const set: MutationSet = {
  migration: "0030_submit_retry_after_publish",
  tests: ["test/reports.test.ts"],
  mutations: [
    {
      name: "missing meter photos do not stop the submit",
      search:
        "IF missing IS NOT NULL OR missing_photos IS NOT NULL OR missing_meter_photos IS NOT NULL THEN",
      replace: "IF missing IS NOT NULL OR missing_photos IS NOT NULL THEN",
    },
    {
      name: "a removed photo counts",
      search: "WHERE p.id = r.photo_id AND p.work_order_id = o.id AND p.deleted_at IS NULL",
      replace: "WHERE p.id = r.photo_id AND p.work_order_id = o.id",
    },
    {
      name: "a removed reading still needs a photo",
      search: "WHERE r.work_order_id = o.id AND r.deleted_at IS NULL\n",
      replace: "WHERE r.work_order_id = o.id\n",
    },
    {
      name: "the list leaves out the meter photos",
      search: ",\n        'missingMeterPhotos', coalesce(missing_meter_photos, '[]')",
      replace: "",
    },
    {
      name: "repeated submit after publishing: not found again",
      search:
        "  IF FOUND THEN\n    RETURN o.status::text;\n  END IF;\n  o := app.report_order(p_id);",
      replace: "  o := app.report_order(p_id);",
    },
    {
      name: "repeated submit: any technician gets the state",
      search: "     AND w.technician_id = auth.uid();",
      replace: ";",
    },
  ],
};

export default set;
