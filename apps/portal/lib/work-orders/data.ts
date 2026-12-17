import "server-only";
import { loadFailed } from "@/lib/data/load-error";
import {
  PROPERTY_TIME_ZONE,
  addDays,
  localToUtc,
  utcToLocal,
  type ChecklistItem,
  type WorkOrderInput,
  type WorkOrderOrigin,
  type WorkOrderPriority,
  type WorkOrderStatus,
  type WorkOrderType,
} from "@pcp/shared";
import { foldDiacritics, likePattern, pageRange } from "@/lib/customers/query";
import type { ScheduleOrder } from "@/lib/schedule/grid";
import { createClient } from "@/lib/supabase/server";
import type { WorkOrderListQuery } from "./query";

// Work orders and checklist templates (AP-40 to AP-43). Reads go through the user's own
// session, so RLS decides what is visible: office staff see the work orders and templates of
// their tenant; owners and (for now) technicians see none.

export type WorkOrderRow = {
  id: string;
  property_id: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  priority: WorkOrderPriority;
  origin: WorkOrderOrigin;
  description: string | null;
  window_from: string | null;
  window_to: string | null;
  technician_id: string | null;
  /** A generated visit's suggested technician (migration 0033); not an assignment. */
  suggested_technician_id?: string | null;
  contract_id: string | null;
  visit_month: string | null;
  visit_number: number | null;
  checklist_template_id: string | null;
  checklist: ChecklistItem[];
  cancel_reason: string | null;
  /** Quotes: the actual cost after the work (migration 0025). */
  actual_cost_cents?: number | null;
  created_at: string;
  updated_at: string;
  property: {
    id: string;
    name: string;
    street: string;
    city: string;
    area_id?: string | null;
    customer: { id: string; name: string } | null;
  } | null;
  technician: { full_name: string } | null;
  contract: { id: string; package_name: string } | null;
  template: { name: string } | null;
};

export type WorkOrderListRow = Pick<
  WorkOrderRow,
  | "id"
  | "type"
  | "status"
  | "priority"
  | "window_from"
  | "window_to"
  | "visit_month"
  | "visit_number"
  | "technician"
  | "contract"
> & { property: { id: string; name: string; city: string } | null };

const detailColumns =
  "id, property_id, type, status, priority, origin, description, window_from, window_to, technician_id, suggested_technician_id, contract_id, visit_month, visit_number, checklist_template_id, checklist, cancel_reason, actual_cost_cents, created_at, updated_at, property:property(id, name, street, city, area_id, customer:customer(id, name)), technician:profiles!work_order_technician_fk(full_name), contract:contract(id, package_name), template:checklist_template(name)";

const listColumns =
  "id, type, status, priority, window_from, window_to, visit_month, visit_number, property:property(id, name, city), technician:profiles!work_order_technician_fk(full_name), contract:contract(id, package_name)";

const scheduleColumns =
  "id, type, status, window_from, window_to, technician_id, suggested_technician_id, visit_month, visit_number, description, technician:profiles!work_order_technician_fk(full_name), suggested:profiles!work_order_suggested_technician_fk(full_name), property:property(id, name, area:area(name)), contract:contract(package_name)";

/** Property ids whose name, address or customer matches the search (at most 1000). */
async function propertiesMatching(q: string): Promise<string[]> {
  const supabase = await createClient();
  const pattern = likePattern(foldDiacritics(q));
  const [byProperty, byCustomer] = await Promise.all([
    supabase.from("property").select("id").ilike("search_text", pattern).limit(1000),
    supabase
      .from("property")
      .select("id, customer!inner(id)")
      .ilike("customer.search_text", pattern)
      .limit(1000),
  ]);
  const failed = byProperty.error ?? byCustomer.error;
  if (failed) loadFailed("Work order search", failed);
  return [
    ...new Set(
      [...(byProperty.data ?? []), ...(byCustomer.data ?? [])].map((row) => row.id as string),
    ),
  ];
}

/** Work orders matching the search and filters, one page: by time, unplanned ones last. */
export async function listWorkOrders(
  query: WorkOrderListQuery,
): Promise<{ rows: WorkOrderListRow[]; total: number } | null> {
  const supabase = await createClient();
  let request = supabase
    .from("work_order")
    .select(listColumns, { count: "exact" })
    .is("deleted_at", null);
  if (query.q) {
    const ids = await propertiesMatching(query.q);
    if (ids.length === 0) return { rows: [], total: 0 };
    request = request.in("property_id", ids);
  }
  if (query.status) request = request.eq("status", query.status);
  if (query.type) request = request.eq("type", query.type);
  if (query.technicianId) request = request.eq("technician_id", query.technicianId);
  const [from, to] = pageRange(query.page);
  const { data, count, error } = await request
    .order("window_from", { ascending: false, nullsFirst: true })
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, to);
  if (error) {
    console.error("Work order list failed", error.message);
    return null;
  }
  return { rows: (data ?? []) as unknown as WorkOrderListRow[], total: count ?? 0 };
}

/** Open work orders of a property (drafts, scheduled, in the field), by time. */
export async function listOpenWorkOrdersOf(propertyId: string): Promise<WorkOrderListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .select(listColumns)
    .eq("property_id", propertyId)
    .is("deleted_at", null)
    .in("status", ["draft", "awaiting_approval", "scheduled", "in_progress"])
    .order("window_from", { ascending: true, nullsFirst: false })
    .limit(20);
  if (error) loadFailed("Work order list", error);
  return (data ?? []) as unknown as WorkOrderListRow[];
}

export async function getWorkOrder(id: string): Promise<WorkOrderRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_order")
    .select(detailColumns)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) loadFailed("Work order", error);
  return (data as unknown as WorkOrderRow | null) ?? null;
}

export type TechnicianOption = { id: string; full_name: string };

/** Active technicians of the tenant, by name. */
export async function listTechnicians(): Promise<TechnicianOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("role", "technician")
    .is("deleted_at", null)
    .order("full_name");
  if (error) loadFailed("Technician list", error);
  return (data ?? []) as TechnicianOption[];
}

/**
 * The orders the schedule needs for a week: those with a window in the week (local days in the
 * properties' time zone) and every draft, for the unassigned list.
 */
export async function listScheduleOrders(monday: string): Promise<ScheduleOrder[] | null> {
  const supabase = await createClient();
  const from = localToUtc(monday, "00:00", PROPERTY_TIME_ZONE);
  const to = localToUtc(addDays(monday, 7), "00:00", PROPERTY_TIME_ZONE);
  const [week, drafts] = await Promise.all([
    supabase
      .from("work_order")
      .select(scheduleColumns)
      .is("deleted_at", null)
      .not("status", "in", "(draft,cancelled,rejected)")
      .gte("window_from", from)
      .lt("window_from", to)
      .order("window_from")
      .limit(2000),
    supabase
      .from("work_order")
      .select(scheduleColumns)
      .is("deleted_at", null)
      .eq("status", "draft")
      .order("visit_month", { ascending: true, nullsFirst: false })
      .order("created_at")
      .limit(500),
  ]);
  if (week.error || drafts.error) {
    console.error("Schedule failed", week.error?.message ?? drafts.error?.message);
    return null;
  }
  return [...(week.data ?? []), ...(drafts.data ?? [])] as unknown as ScheduleOrder[];
}

export function workOrderColumnsFrom(input: WorkOrderInput) {
  return {
    type: input.type,
    priority: input.priority,
    description: input.description,
    window_from: input.windowFrom,
    window_to: input.windowTo,
    technician_id: input.technicianId,
    checklist_template_id: input.checklistTemplateId,
  };
}

/** Form values (local date and times) of a work order. */
export function workOrderFormValues(row: WorkOrderRow): Record<string, string> {
  const from = row.window_from ? utcToLocal(row.window_from, PROPERTY_TIME_ZONE) : null;
  const to = row.window_to ? utcToLocal(row.window_to, PROPERTY_TIME_ZONE) : null;
  return {
    propertyId: row.property_id,
    type: row.type,
    priority: row.priority,
    description: row.description ?? "",
    date: from?.date ?? "",
    timeFrom: from?.time ?? "",
    timeTo: to?.time ?? "",
    technicianId: row.technician_id ?? "",
    checklistTemplateId: row.checklist_template_id ?? "",
  };
}

// --- Checklist templates -----------------------------------------------------------------------

export type ChecklistTemplateRow = {
  id: string;
  name: string;
  work_order_type: WorkOrderType;
  package_id: string | null;
  items: ChecklistItem[];
  active: boolean;
  updated_at: string;
  package: { name: string } | null;
};

const templateColumns =
  "id, name, work_order_type, package_id, items, active, updated_at, package:package(name)";

/** Templates by type, then the default before the package ones; activeOnly for choosing one. */
export async function listChecklistTemplates({ activeOnly = false } = {}): Promise<
  ChecklistTemplateRow[]
> {
  const supabase = await createClient();
  let request = supabase.from("checklist_template").select(templateColumns).is("deleted_at", null);
  if (activeOnly) request = request.eq("active", true);
  const { data, error } = await request
    .order("work_order_type")
    .order("package_id", { ascending: true, nullsFirst: true })
    .order("name");
  if (error) loadFailed("Checklist list", error);
  return (data ?? []) as unknown as ChecklistTemplateRow[];
}

export async function getChecklistTemplate(id: string): Promise<ChecklistTemplateRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("checklist_template")
    .select(templateColumns)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) loadFailed("Checklist template", error);
  return (data as unknown as ChecklistTemplateRow | null) ?? null;
}

/** The active default template of a type (no package), for orders entered by hand. */
export async function defaultTemplateId(type: WorkOrderType): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("checklist_template")
    .select("id")
    .eq("work_order_type", type)
    .is("package_id", null)
    .eq("active", true)
    .is("deleted_at", null)
    .maybeSingle<{ id: string }>();
  if (error) loadFailed("Default checklist template", error);
  return data?.id ?? null;
}
