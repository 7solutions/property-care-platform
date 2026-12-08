import "server-only";
import { loadFailed } from "@/lib/data/load-error";
import type {
  BillingAddress,
  CustomerInput,
  CustomerRole,
  CustomerSource,
  CustomerStatus,
  Language,
} from "@pcp/shared";
import { createClient } from "@/lib/supabase/server";
import { foldDiacritics, likePattern, pageRange, type CustomerListQuery } from "./query";

// Reads go through the user's own Supabase session, so RLS decides what is visible (rule 3).

export type CustomerRow = {
  id: string;
  name: string;
  country_of_residence: string | null;
  language: Language;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  billing_address: BillingAddress | null;
  tax_number: string | null;
  notes: string | null;
  status: CustomerStatus;
  source: CustomerSource | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type CustomerListRow = Pick<
  CustomerRow,
  "id" | "name" | "country_of_residence" | "phone" | "email" | "status" | "source"
>;

export type MemberRow = {
  id: string;
  role: CustomerRole;
  can_approve: boolean;
  profile: { id: string; full_name: string; email: string; phone: string | null };
};

const customerColumns =
  "id, name, country_of_residence, language, phone, email, whatsapp, billing_address, tax_number, notes, status, source, created_at, updated_at, deleted_at";

/** Active (not deleted) customers matching the search and status, one page, by name. */
export async function listCustomers(
  query: CustomerListQuery,
): Promise<{ rows: CustomerListRow[]; total: number } | null> {
  const supabase = await createClient();
  let request = supabase
    .from("customer")
    .select("id, name, country_of_residence, phone, email, status, source", { count: "exact" })
    .is("deleted_at", null);
  if (query.q) request = request.ilike("search_text", likePattern(foldDiacritics(query.q)));
  if (query.status) request = request.eq("status", query.status);
  const [from, to] = pageRange(query.page);
  const { data, count, error } = await request.order("name").order("id").range(from, to);
  if (error) {
    console.error("Customer list failed", error.message);
    return null;
  }
  return { rows: (data ?? []) as CustomerListRow[], total: count ?? 0 };
}

export async function getCustomer(id: string): Promise<CustomerRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer")
    .select(customerColumns)
    .eq("id", id)
    .maybeSingle();
  if (error) loadFailed("Customer", error);
  return (data as CustomerRow | null) ?? null;
}

/** Active family members of a customer: owners first, then by name. */
export async function listMembers(customerId: string): Promise<MemberRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_member")
    .select("id, role, can_approve, profile:profiles(id, full_name, email, phone)")
    .eq("customer_id", customerId)
    .is("deleted_at", null);
  if (error) loadFailed("Member list", error);
  const rows = (data ?? []) as unknown as MemberRow[];
  return rows.sort(
    (a, b) =>
      Number(b.role === "owner") - Number(a.role === "owner") ||
      a.profile.full_name.localeCompare(b.profile.full_name, "bs"),
  );
}

/** Column values for an insert or update from validated form input. */
export function customerColumnsFrom(input: CustomerInput) {
  return {
    name: input.name,
    country_of_residence: input.countryOfResidence,
    language: input.language,
    phone: input.phone,
    email: input.email,
    whatsapp: input.whatsapp,
    billing_address: input.billingAddress,
    tax_number: input.taxNumber,
    notes: input.notes,
    status: input.status,
    source: input.source,
  };
}

/** Form field values (strings) for editing an existing customer. */
export function customerFormValues(row: CustomerRow): Record<string, string> {
  const address = row.billing_address;
  return {
    name: row.name,
    countryOfResidence: row.country_of_residence ?? "",
    language: row.language,
    phone: row.phone ?? "",
    email: row.email ?? "",
    whatsapp: row.whatsapp ?? "",
    billingStreet: address?.street ?? "",
    billingPostalCode: address?.postalCode ?? "",
    billingCity: address?.city ?? "",
    billingCountry: address?.country ?? "",
    taxNumber: row.tax_number ?? "",
    notes: row.notes ?? "",
    status: row.status,
    source: row.source ?? "",
  };
}
