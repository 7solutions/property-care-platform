"use server";

import { revalidatePath } from "next/cache";
import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

// AP-45: publishing reports without findings automatically is a tenant setting. Admins only;
// the database function checks the role again and audits the change (migration 0016).

export type ReportSettingsState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | { status: "error"; error: "notAllowed" | "unavailable" };

export async function saveReportSettings(
  _previous: ReportSettingsState,
  formData: FormData,
): Promise<ReportSettingsState> {
  const session = await getSession();
  if (!canAct(session, "settings.manage")) return { status: "error", error: "notAllowed" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_auto_publish_clean_reports", {
    p_enabled: formData.get("autoPublishCleanReports") === "on",
  });
  if (error) {
    if (error.code === "42501") return { status: "error", error: "notAllowed" };
    console.error("Report settings failed", error.message);
    return { status: "error", error: "unavailable" };
  }
  revalidatePath("/settings/reports");
  return { status: "done", at: Date.now() };
}
