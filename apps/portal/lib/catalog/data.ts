import "server-only";
import { loadFailed } from "@/lib/data/load-error";
import {
  centsToInput,
  type CatalogItemInput,
  type Currency,
  type PackageInput,
  type ServiceUnit,
} from "@pcp/shared";
import { createClient } from "@/lib/supabase/server";

// Packages, areas and the price list (AP-31, AP-32). Read through the user's own session:
// office staff see them (RLS); only admins write them.

export type PackageRow = {
  id: string;
  name: string;
  description: string | null;
  visits_per_month: number;
  included_services: string[];
  price_cents: number;
  currency: Currency;
  active: boolean;
  sort_order: number;
  updated_at: string;
};

export type AreaRow = { id: string; name: string; active: boolean; sort_order: number };

export type CatalogItemRow = {
  id: string;
  name: string;
  description: string | null;
  unit: ServiceUnit;
  requires_approval: boolean;
  active: boolean;
  sort_order: number;
  updated_at: string;
  prices: { id: string; area_id: string; price_cents: number; currency: Currency }[];
};

const packageColumns =
  "id, name, description, visits_per_month, included_services, price_cents, currency, active, sort_order, updated_at";

/** Packages by catalogue order; activeOnly for choosing one for a new contract. */
export async function listPackages({ activeOnly = false } = {}): Promise<PackageRow[]> {
  const supabase = await createClient();
  let request = supabase.from("package").select(packageColumns).is("deleted_at", null);
  if (activeOnly) request = request.eq("active", true);
  const { data, error } = await request.order("sort_order").order("name");
  if (error) loadFailed("Package list", error);
  return (data ?? []) as PackageRow[];
}

export async function getPackage(id: string): Promise<PackageRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("package")
    .select(packageColumns)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) loadFailed("Package", error);
  return (data as PackageRow | null) ?? null;
}

export async function listAreas(): Promise<AreaRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("area")
    .select("id, name, active, sort_order")
    .is("deleted_at", null)
    .order("sort_order")
    .order("name");
  if (error) loadFailed("Area list", error);
  return (data ?? []) as AreaRow[];
}

const itemColumns =
  "id, name, description, unit, requires_approval, active, sort_order, updated_at, prices:service_price(id, area_id, price_cents, currency, deleted_at)";

type ItemWithDeleted = Omit<CatalogItemRow, "prices"> & {
  prices: (CatalogItemRow["prices"][number] & { deleted_at: string | null })[];
};

const withoutDeletedPrices = (row: ItemWithDeleted): CatalogItemRow => ({
  ...row,
  prices: row.prices
    .filter((price) => price.deleted_at === null)
    .map(({ deleted_at: _, ...price }) => price),
});

/** Extra services with their current price per area. */
export async function listCatalogItems(): Promise<CatalogItemRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("service_catalog_item")
    .select(itemColumns)
    .is("deleted_at", null)
    .order("sort_order")
    .order("name");
  if (error) loadFailed("Price list", error);
  return ((data ?? []) as unknown as ItemWithDeleted[]).map(withoutDeletedPrices);
}

export async function getCatalogItem(id: string): Promise<CatalogItemRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("service_catalog_item")
    .select(itemColumns)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) loadFailed("Catalog item", error);
  return data ? withoutDeletedPrices(data as unknown as ItemWithDeleted) : null;
}

export function packageColumnsFrom(input: PackageInput) {
  return {
    name: input.name,
    description: input.description,
    visits_per_month: input.visitsPerMonth,
    included_services: input.includedServices,
    price_cents: input.priceCents,
    currency: input.currency,
    active: input.active,
  };
}

export function packageFormValues(row: PackageRow): Record<string, string> {
  return {
    name: row.name,
    description: row.description ?? "",
    visitsPerMonth: String(row.visits_per_month),
    includedServices: row.included_services.join("\n"),
    price: centsToInput(row.price_cents),
    currency: row.currency,
    active: row.active ? "on" : "",
  };
}

export function catalogItemColumnsFrom(input: CatalogItemInput) {
  return {
    name: input.name,
    description: input.description,
    unit: input.unit,
    requires_approval: input.requiresApproval,
    active: input.active,
  };
}

export function catalogItemFormValues(row: CatalogItemRow): Record<string, string> {
  const values: Record<string, string> = {
    name: row.name,
    description: row.description ?? "",
    unit: row.unit,
    requiresApproval: row.requires_approval ? "on" : "",
    active: row.active ? "on" : "",
  };
  for (const price of row.prices)
    values[`price_${price.area_id}`] = centsToInput(price.price_cents);
  return values;
}
