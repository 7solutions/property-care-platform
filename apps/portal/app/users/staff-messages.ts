import { format, getMessages } from "@/lib/i18n";
import type { StaffActionState } from "./staff-actions";

const t = getMessages().users.staff;

/** The localised line for an action's result. */
export function staffResultMessage(state: StaffActionState): string | null {
  if (state.status === "done") return t.done[state.done];
  if (state.status === "error") {
    if (state.error === "openOrders") {
      return format(t.errors.openOrders, { count: String(state.openOrders ?? "?") });
    }
    return t.errors[state.error];
  }
  return null;
}
