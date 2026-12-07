import type { CustomerStatus } from "@pcp/shared";
import type { PillTone } from "@/components/layout/status-pill";

/** Pill tone per customer status; the status word is always shown with it. */
export const customerStatusTone: Record<CustomerStatus, PillTone> = {
  active: "brand",
  lead: "info",
  paused: "warning",
  cancelled: "neutral",
};
