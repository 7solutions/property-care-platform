import "server-only";
import { loadFailed } from "@/lib/data/load-error";
import {
  PROPERTY_TIME_ZONE,
  centsToInput,
  effectiveContractStatus,
  todayIn,
  type ContractInput,
  type ContractStatus,
  type ContractTermsInput,
  type Currency,
} from "@pcp/shared";
import { foldDiacritics, likePattern, pageRange } from "@/lib/customers/query";
import { createClient } from "@/lib/supabase/server";
import type { ContractListQuery } from "./query";

// Contracts (AP-30). Reads go through the user's own session, so RLS decides what is visible:
// office staff see all contracts of their tenant. The status shown is the effective one: an
// active contract whose last day has passed counts as ended (no daily job yet).

/** Today in the properties' time zone: an end date is the contract's last day there. */
export const contractToday = () => todayIn(PROPERTY_TIME_ZONE);

export type ContractRow = {
  id: string;
  customer_id: string;
  property_id: string;
  package_id: string;
  status: ContractStatus;
  package_name: string;
  visits_per_month: number;
  included_services: string[];
  price_cents: number;
  currency: Currency;
  start_date: string;
  end_date: string | null;
  notice_period_days: number;
  limit_without_approval_cents: number;
  emergency_limit_cents: number;
  response_deadline_hours: number;
  scope_of_authority: string | null;
  notes: string | null;
  activated_at: string | null;
  updated_at: string;
  property: { id: string; name: string; street: string; city: string } | null;
  customer: { id: string; name: string } | null;
  activated_by_profile: { full_name: string } | null;
  /** Derived: ended once the end date has passed. */
  effectiveStatus: ContractStatus;
};

export type ContractListRow = Pick<
  ContractRow,
  | "id"
  | "status"
  | "package_name"
  | "price_cents"
  | "currency"
  | "start_date"
  | "end_date"
  | "property"
  | "customer"
  | "effectiveStatus"
>;

const contractColumns =
  "id, customer_id, property_id, package_id, status, package_name, visits_per_month, included_services, price_cents, currency, start_date, end_date, notice_period_days, limit_without_approval_cents, emergency_limit_cents, response_deadline_hours, scope_of_authority, notes, activated_at, updated_at, property:property!contract_property_customer_fk(id, name, street, city), customer:customer(id, name), activated_by_profile:profiles(full_name)";

const listColumns =
  "id, status, package_name, price_cents, currency, start_date, end_date, property:property!contract_property_customer_fk(id, name, street, city), customer:customer(id, name)";

function withEffectiveStatus<T extends { status: ContractStatus; end_date: string | null }>(
  row: T,
  today: string,
): T & { effectiveStatus: ContractStatus } {
  return {
    ...row,
    effectiveStatus: effectiveContractStatus({ status: row.status, endDate: row.end_date }, today),
  };
}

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
  if (failed) loadFailed("Contract search", failed);
  return [
    ...new Set(
      [...(byProperty.data ?? []), ...(byCustomer.data ?? [])].map((row) => row.id as string),
    ),
  ];
}

/** Contracts matching the search and filters, one page, newest start first. */
export async function listContracts(
  query: ContractListQuery,
): Promise<{ rows: ContractListRow[]; total: number } | null> {
  const supabase = await createClient();
  const today = contractToday();
  let request = supabase
    .from("contract")
    .select(listColumns, { count: "exact" })
    .is("deleted_at", null);
  if (query.q) {
    const ids = await propertiesMatching(query.q);
    if (ids.length === 0) return { rows: [], total: 0 };
    request = request.in("property_id", ids);
  }
  if (query.status === "draft") request = request.eq("status", "draft");
  if (query.status === "active") {
    request = request.eq("status", "active").or(`end_date.is.null,end_date.gte.${today}`);
  }
  if (query.status === "ended") {
    request = request.or(`status.eq.ended,and(status.eq.active,end_date.lt.${today})`);
  }
  if (query.packageId) request = request.eq("package_id", query.packageId);
  const [from, to] = pageRange(query.page);
  const { data, count, error } = await request
    .order("start_date", { ascending: false })
    .order("id")
    .range(from, to);
  if (error) {
    console.error("Contract list failed", error.message);
    return null;
  }
  const rows = (data ?? []) as unknown as Omit<ContractListRow, "effectiveStatus">[];
  return { rows: rows.map((row) => withEffectiveStatus(row, today)), total: count ?? 0 };
}

/** Contracts of one property or customer, newest start first (for their pages). */
export async function listContractsOf(
  column: "property_id" | "customer_id",
  id: string,
): Promise<ContractListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract")
    .select(listColumns)
    .eq(column, id)
    .is("deleted_at", null)
    .order("start_date", { ascending: false });
  if (error) loadFailed("Contract list", error);
  const today = contractToday();
  return ((data ?? []) as unknown as Omit<ContractListRow, "effectiveStatus">[]).map((row) =>
    withEffectiveStatus(row, today),
  );
}

export async function getContract(id: string): Promise<ContractRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract")
    .select(contractColumns)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) loadFailed("Contract", error);
  if (!data) return null;
  return withEffectiveStatus(
    data as unknown as Omit<ContractRow, "effectiveStatus">,
    contractToday(),
  );
}

/** Active properties for the new-contract form, with their customer. */
export async function listPropertyOptions(): Promise<
  { id: string; name: string; customer_id: string; customer: { name: string } | null }[]
> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("property")
    .select("id, name, customer_id, customer:customer(name)")
    .is("deleted_at", null)
    .order("name")
    .limit(1000);
  if (error) loadFailed("Property options", error);
  return (data ?? []) as unknown as {
    id: string;
    name: string;
    customer_id: string;
    customer: { name: string } | null;
  }[];
}

export function contractTermsColumnsFrom(input: ContractTermsInput) {
  return {
    notice_period_days: input.noticePeriodDays,
    limit_without_approval_cents: input.limitWithoutApprovalCents,
    emergency_limit_cents: input.emergencyLimitCents,
    response_deadline_hours: input.responseDeadlineHours,
    scope_of_authority: input.scopeOfAuthority,
    notes: input.notes,
  };
}

/** Columns of a draft; without a price the database takes the package price. */
export function contractDraftColumnsFrom(input: ContractInput) {
  return {
    package_id: input.packageId,
    start_date: input.startDate,
    ...(input.priceCents === null ? {} : { price_cents: input.priceCents }),
    ...contractTermsColumnsFrom(input),
  };
}

export function contractFormValues(row: ContractRow): Record<string, string> {
  return {
    propertyId: row.property_id,
    packageId: row.package_id,
    price: centsToInput(row.price_cents),
    startDate: row.start_date,
    noticePeriodDays: String(row.notice_period_days),
    limitWithoutApproval: centsToInput(row.limit_without_approval_cents),
    emergencyLimit: centsToInput(row.emergency_limit_cents),
    responseDeadlineHours: String(row.response_deadline_hours),
    scopeOfAuthority: row.scope_of_authority ?? "",
    notes: row.notes ?? "",
  };
}
