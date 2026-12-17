"use server";

import { canAct } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { acknowledgeAlert } from "@/lib/field/office";
import { ReportError } from "@/lib/reports/errors";
import { createClient } from "@/lib/supabase/server";

export type AcknowledgeResult = { ok: true } | { ok: false; error: "notAllowed" | "unavailable" };

/**
 * "Preuzeto" on an urgent finding (FA-32): office staff; the database checks the role and tenant
 * again and audits it. An alert someone else already took over (or that is gone) counts as done.
 */
export async function acknowledgeFieldAlert(id: string): Promise<AcknowledgeResult> {
  const session = await getSession();
  if (!canAct(session, "workOrder.view")) return { ok: false, error: "notAllowed" };
  try {
    await acknowledgeAlert(await createClient(), id);
    return { ok: true };
  } catch (error) {
    if (error instanceof ReportError && error.code === "not_found") return { ok: true };
    if (error instanceof ReportError && error.code === "forbidden") {
      return { ok: false, error: "notAllowed" };
    }
    return { ok: false, error: "unavailable" };
  }
}
