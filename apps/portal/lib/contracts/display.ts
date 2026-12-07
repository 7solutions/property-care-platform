import type { ContractStatus } from "@pcp/shared";
import type { PillTone } from "@/components/layout/status-pill";

/** Pill tones for the effective status; the word is always shown with the colour. */
export const contractStatusTone: Record<ContractStatus, PillTone> = {
  draft: "info",
  active: "brand",
  ended: "neutral",
};
