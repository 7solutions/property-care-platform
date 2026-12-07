import type { InstallationState, PropertyStatus, RoomCondition } from "@pcp/shared";
import type { PillTone } from "@/components/layout/status-pill";

/** Pill tones; the word is always shown with the colour. */
export const propertyStatusTone: Record<PropertyStatus, PillTone> = {
  active: "brand",
  inactive: "neutral",
};

export const roomConditionTone: Record<RoomCondition, PillTone> = {
  good: "brand",
  attention: "warning",
  defect: "danger",
};

export const installationStateTone: Record<InstallationState, PillTone> = {
  ok: "brand",
  attention: "warning",
  defect: "danger",
  none: "neutral",
};

/** Bosnian number format for areas and meter readings: 1.234,5 */
export function formatNumber(value: number | string): string {
  return new Intl.NumberFormat("bs", { maximumFractionDigits: 3 }).format(Number(value));
}
