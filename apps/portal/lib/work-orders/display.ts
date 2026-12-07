import {
  PROPERTY_TIME_ZONE,
  utcToLocal,
  type WorkOrderStatus,
  type WorkOrderType,
} from "@pcp/shared";
import type { PillTone } from "@/components/layout/status-pill";
import { formatDate } from "@/lib/format";

/** Pill tones for the status; the word is always shown with the colour. */
export const workOrderStatusTone: Record<WorkOrderStatus, PillTone> = {
  draft: "neutral",
  awaiting_approval: "warning",
  scheduled: "info",
  in_progress: "warning",
  completed: "brand",
  reviewed: "brand",
  invoiced: "neutral",
  cancelled: "neutral",
  rejected: "danger",
};

/**
 * Schedule card colours by type (schedule mockup): visit brand, intervention danger, arrival
 * preparation warning, initial inspection info. The others follow the nearest of these.
 */
export const workOrderTypeCard: Record<WorkOrderType, string> = {
  visit: "bg-brand-soft text-brand",
  intervention: "bg-danger-soft text-danger-ink",
  arrival_preparation: "bg-warning-soft text-warning",
  final_cleaning: "bg-warning-soft text-warning",
  seasonal: "bg-surface-sunken text-ink-secondary",
  sensor_installation: "bg-info-soft text-info",
  initial_inspection: "bg-info-soft text-info",
};

/** The type's colour as text only (the unassigned cards on surface-raised). */
export const workOrderTypeText: Record<WorkOrderType, string> = {
  visit: "text-brand",
  intervention: "text-danger-ink",
  arrival_preparation: "text-warning",
  final_cleaning: "text-warning",
  seasonal: "text-ink-secondary",
  sensor_installation: "text-info",
  initial_inspection: "text-info",
};

/** "08.12.2026, 08:00–10:00" in the properties' time zone, or null without a window. */
export function formatWindow(from: string | null, to: string | null): string | null {
  if (!from || !to) return null;
  const start = utcToLocal(from, PROPERTY_TIME_ZONE);
  const end = utcToLocal(to, PROPERTY_TIME_ZONE);
  const sameDay = start.date === end.date;
  return sameDay
    ? `${formatDate(from)}, ${start.time}–${end.time}`
    : `${formatDate(from)}, ${start.time} – ${formatDate(to)}, ${end.time}`;
}
