import { utcToLocal, type WorkOrderStatus, type WorkOrderType } from "@pcp/shared";

/** A work order as the schedule reads it (one query for the week, one for the drafts). */
export type ScheduleOrder = {
  id: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  window_from: string | null;
  window_to: string | null;
  technician_id: string | null;
  technician: { full_name: string } | null;
  /** A generated visit's suggested technician (migration 0033). */
  suggested_technician_id?: string | null;
  suggested?: { full_name: string } | null;
  visit_month: string | null;
  visit_number: number | null;
  /** The reason shown for unassigned orders that are not package visits. */
  description?: string | null;
  property: { id: string; name: string; area: { name: string } | null } | null;
  contract: { package_name: string } | null;
};

export type ScheduleCard = {
  id: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  /** Local start time "HH:MM", or null without a window. */
  time: string | null;
  /** Local day of the window. */
  date: string | null;
  windowFrom: string | null;
  windowTo: string | null;
  technicianId: string | null;
  /** The suggestion the dispatcher accepts with one click (only while unassigned). */
  suggestedTechnicianId: string | null;
  suggestedTechnicianName: string | null;
  propertyName: string;
  areaName: string | null;
  packageName: string | null;
  visitNumber: number | null;
  visitMonth: string | null;
  description: string | null;
};

export type ScheduleRow = {
  technician: { id: string; full_name: string };
  /** Areas of the technician's orders this week (technicians have no area of their own). */
  areas: string[];
  count: number;
  cells: Record<string, ScheduleCard[]>;
};

export type Schedule = { rows: ScheduleRow[]; unassigned: ScheduleCard[]; weekCount: number };

/** Statuses that are not on the board: drafts wait in the aside, the others are gone. */
const offBoard: WorkOrderStatus[] = ["draft", "cancelled", "rejected"];

const byName = (a: string, b: string) => a.localeCompare(b, "bs");

function toCard(order: ScheduleOrder, timeZone: string): ScheduleCard {
  const local = order.window_from ? utcToLocal(order.window_from, timeZone) : null;
  return {
    id: order.id,
    type: order.type,
    status: order.status,
    time: local?.time ?? null,
    date: local?.date ?? null,
    windowFrom: order.window_from,
    windowTo: order.window_to,
    technicianId: order.technician_id,
    suggestedTechnicianId: order.suggested_technician_id ?? null,
    suggestedTechnicianName: order.suggested?.full_name ?? null,
    propertyName: order.property?.name ?? "–",
    areaName: order.property?.area?.name ?? null,
    packageName: order.contract?.package_name ?? null,
    visitNumber: order.visit_number,
    visitMonth: order.visit_month,
    description: order.description ?? null,
  };
}

/**
 * The week view (AP-41): one row per technician with their orders on the local day, and the
 * drafts (no date or no technician yet) in the unassigned list, oldest visit month first.
 */
export function buildSchedule({
  orders,
  technicians,
  days,
  timeZone,
}: {
  orders: ScheduleOrder[];
  technicians: { id: string; full_name: string }[];
  days: string[];
  timeZone: string;
}): Schedule {
  const emptyCells = () => Object.fromEntries(days.map((day) => [day, [] as ScheduleCard[]]));
  const rows = new Map<string, ScheduleRow & { areaSet: Set<string> }>();
  const rowFor = (id: string, fullName: string) => {
    let row = rows.get(id);
    if (!row) {
      row = {
        technician: { id, full_name: fullName },
        areas: [],
        areaSet: new Set(),
        count: 0,
        cells: emptyCells(),
      };
      rows.set(id, row);
    }
    return row;
  };
  for (const technician of technicians) rowFor(technician.id, technician.full_name);

  const unassigned: ScheduleCard[] = [];
  let weekCount = 0;
  for (const order of orders) {
    if (order.status === "draft") {
      unassigned.push(toCard(order, timeZone));
      continue;
    }
    if (offBoard.includes(order.status) || !order.technician_id || !order.window_from) continue;
    const card = toCard(order, timeZone);
    if (!card.date || !days.includes(card.date)) continue;
    const row = rowFor(order.technician_id, order.technician?.full_name ?? "–");
    row.cells[card.date]!.push(card);
    row.count += 1;
    if (card.areaName) row.areaSet.add(card.areaName);
    weekCount += 1;
  }

  for (const row of rows.values()) {
    for (const day of days)
      row.cells[day]!.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
    row.areas = [...row.areaSet].sort(byName);
  }
  unassigned.sort((a, b) => {
    if (a.visitMonth !== b.visitMonth) {
      if (a.visitMonth === null) return 1;
      if (b.visitMonth === null) return -1;
      return a.visitMonth.localeCompare(b.visitMonth);
    }
    return (a.visitNumber ?? 0) - (b.visitNumber ?? 0) || byName(a.propertyName, b.propertyName);
  });

  return {
    rows: [...rows.values()]
      .map(({ areaSet: _areaSet, ...row }) => row)
      .sort((a, b) => byName(a.technician.full_name, b.technician.full_name)),
    unassigned,
    weekCount,
  };
}
