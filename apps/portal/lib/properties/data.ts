import "server-only";
import {
  photoBucket,
  type AccessInput,
  type AssetInput,
  type AssetType,
  type InspectionInput,
  type InspectionStatus,
  type Installations,
  type MeterType,
  type MeterUnit,
  type Meters,
  type PropertyFeature,
  type PropertyInput,
  type PropertyStatus,
  type PropertyType,
  type RoomCondition,
} from "@pcp/shared";
import { foldDiacritics, likePattern, pageRange } from "@/lib/customers/query";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { photoViewSeconds } from "./photos";
import type { PropertyListQuery } from "./query";

// Reads go through the user's own Supabase session, so RLS decides what is visible (rule 3).
// Only the signed view links for photos use the service role, after RLS returned the rows.

export type PropertyRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  name: string;
  street: string;
  postal_code: string | null;
  city: string;
  area_id: string | null;
  area: { id: string; name: string } | null;
  latitude: string | null;
  longitude: string | null;
  type: PropertyType;
  living_area_m2: number | null;
  plot_area_m2: number | null;
  features: PropertyFeature[];
  status: PropertyStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  customer: { id: string; name: string } | null;
};

export type PropertyListRow = Pick<
  PropertyRow,
  "id" | "name" | "street" | "postal_code" | "city" | "area" | "type" | "status" | "customer"
>;

export type AccessRow = {
  id: string;
  key_location: string | null;
  door_code: string | null;
  alarm_code: string | null;
  neighbour_name: string | null;
  neighbour_phone: string | null;
  notes: string | null;
  updated_at: string;
};

export type RoomRow = { id: string; name: string; sort_order: number };

export type AssetRow = {
  id: string;
  type: AssetType;
  make_model: string | null;
  installed_year: number | null;
  warranty_until: string | null;
  last_service_on: string | null;
  notes: string | null;
};

export type InspectionRow = {
  id: string;
  property_id: string;
  status: InspectionStatus;
  inspected_on: string | null;
  installations: Partial<Installations>;
  meters: Partial<Meters>;
  risks: string | null;
  notes: string | null;
  completed_at: string | null;
  completed_by_profile: { full_name: string } | null;
  updated_at: string;
};

export type InspectionRoomRow = {
  id: string;
  room_id: string;
  room_name: string | null;
  condition: RoomCondition | null;
  note: string | null;
};

export type PhotoRow = {
  id: string;
  room_id: string | null;
  storage_path: string;
  taken_at: string | null;
  created_at: string;
  url: string | null;
};

export type AddendumRow = {
  id: string;
  text: string;
  created_at: string;
  author: { full_name: string } | null;
};

const propertyColumns =
  "id, tenant_id, customer_id, name, street, postal_code, city, area_id, latitude, longitude, type, living_area_m2, plot_area_m2, features, status, notes, created_at, updated_at, deleted_at, customer:customer(id, name), area:area(id, name)";

const listColumns =
  "id, name, street, postal_code, city, type, status, customer:customer(id, name), area:area(id, name)";

/** Active (not deleted) properties matching the search and status, one page, by name. */
export async function listProperties(
  query: PropertyListQuery,
): Promise<{ rows: PropertyListRow[]; total: number } | null> {
  const supabase = await createClient();
  let request = supabase
    .from("property")
    .select(listColumns, { count: "exact" })
    .is("deleted_at", null);
  if (query.q) request = request.ilike("search_text", likePattern(foldDiacritics(query.q)));
  if (query.status) request = request.eq("status", query.status);
  const [from, to] = pageRange(query.page);
  const { data, count, error } = await request.order("name").order("id").range(from, to);
  if (error) {
    console.error("Property list failed", error.message);
    return null;
  }
  return { rows: (data ?? []) as unknown as PropertyListRow[], total: count ?? 0 };
}

/** A customer's active properties, for the customer detail page. */
export async function listCustomerProperties(customerId: string): Promise<PropertyListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("property")
    .select(listColumns)
    .eq("customer_id", customerId)
    .is("deleted_at", null)
    .order("name");
  if (error) {
    console.error("Customer property list failed", error.message);
    return [];
  }
  return (data ?? []) as unknown as PropertyListRow[];
}

export async function getProperty(id: string): Promise<PropertyRow | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("property")
    .select(propertyColumns)
    .eq("id", id)
    .maybeSingle();
  return (data as unknown as PropertyRow | null) ?? null;
}

/** Active customers for the property form's customer choice, by name. */
export async function listCustomerOptions(): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer")
    .select("id, name")
    .is("deleted_at", null)
    .order("name")
    .limit(1000);
  if (error) {
    console.error("Customer options failed", error.message);
    return [];
  }
  return (data ?? []) as { id: string; name: string }[];
}

/** Access details: only office staff get a row back (RLS). */
export async function getAccess(propertyId: string): Promise<AccessRow | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("property_access")
    .select(
      "id, key_location, door_code, alarm_code, neighbour_name, neighbour_phone, notes, updated_at",
    )
    .eq("property_id", propertyId)
    .is("deleted_at", null)
    .maybeSingle();
  return (data as AccessRow | null) ?? null;
}

export async function listRooms(propertyId: string): Promise<RoomRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("room")
    .select("id, name, sort_order")
    .eq("property_id", propertyId)
    .is("deleted_at", null)
    .order("sort_order")
    .order("created_at");
  if (error) {
    console.error("Room list failed", error.message);
    return [];
  }
  return (data ?? []) as RoomRow[];
}

export async function listAssets(propertyId: string): Promise<AssetRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("asset")
    .select("id, type, make_model, installed_year, warranty_until, last_service_on, notes")
    .eq("property_id", propertyId)
    .is("deleted_at", null)
    .order("created_at");
  if (error) {
    console.error("Asset list failed", error.message);
    return [];
  }
  return (data ?? []) as AssetRow[];
}

export async function getInitialInspection(propertyId: string): Promise<InspectionRow | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("inspection")
    .select(
      "id, property_id, status, inspected_on, installations, meters, risks, notes, completed_at, updated_at, completed_by_profile:profiles(full_name)",
    )
    .eq("property_id", propertyId)
    .eq("kind", "initial")
    .is("deleted_at", null)
    .maybeSingle();
  return (data as unknown as InspectionRow | null) ?? null;
}

export async function listInspectionRooms(inspectionId: string): Promise<InspectionRoomRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inspection_room")
    .select("id, room_id, room_name, condition, note")
    .eq("inspection_id", inspectionId);
  if (error) {
    console.error("Inspection room list failed", error.message);
    return [];
  }
  return (data ?? []) as InspectionRoomRow[];
}

/**
 * Photos of an inspection, oldest first, each with a signed view link valid for ten minutes.
 * The rows come through RLS; only then does the service role sign their paths.
 */
export async function listPhotos(inspectionId: string): Promise<PhotoRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("photo")
    .select("id, room_id, storage_path, taken_at, created_at")
    .eq("inspection_id", inspectionId)
    .order("created_at");
  if (error) {
    console.error("Photo list failed", error.message);
    return [];
  }
  const rows = (data ?? []) as Omit<PhotoRow, "url">[];
  if (rows.length === 0) return [];
  const { data: signed, error: signError } = await createAdminClient()
    .storage.from(photoBucket)
    .createSignedUrls(
      rows.map((row) => row.storage_path),
      photoViewSeconds,
    );
  if (signError) console.error("Photo links failed", signError.message);
  const urls = new Map((signed ?? []).map((entry) => [entry.path, entry.signedUrl]));
  return rows.map((row) => ({ ...row, url: urls.get(row.storage_path) ?? null }));
}

export async function listAddenda(inspectionId: string): Promise<AddendumRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inspection_addendum")
    .select("id, text, created_at, author:profiles(full_name)")
    .eq("inspection_id", inspectionId)
    .order("created_at");
  if (error) {
    console.error("Addendum list failed", error.message);
    return [];
  }
  return (data ?? []) as unknown as AddendumRow[];
}

/** Column values for an insert or update from validated form input. */
export function propertyColumnsFrom(input: PropertyInput) {
  return {
    name: input.name,
    street: input.street,
    postal_code: input.postalCode,
    city: input.city,
    area_id: input.areaId,
    latitude: input.latitude,
    longitude: input.longitude,
    type: input.type,
    living_area_m2: input.livingAreaM2,
    plot_area_m2: input.plotAreaM2,
    features: input.features,
    status: input.status,
    notes: input.notes,
  };
}

/** Form field values (strings) for editing an existing property. */
export function propertyFormValues(row: PropertyRow): Record<string, string | string[]> {
  return {
    customerId: row.customer_id,
    name: row.name,
    street: row.street,
    postalCode: row.postal_code ?? "",
    city: row.city,
    areaId: row.area_id ?? "",
    gps: row.latitude !== null && row.longitude !== null ? `${row.latitude}, ${row.longitude}` : "",
    type: row.type,
    livingAreaM2: row.living_area_m2 === null ? "" : String(row.living_area_m2),
    plotAreaM2: row.plot_area_m2 === null ? "" : String(row.plot_area_m2),
    features: row.features,
    status: row.status,
    notes: row.notes ?? "",
  };
}

export function accessColumnsFrom(input: AccessInput) {
  return {
    key_location: input.keyLocation,
    door_code: input.doorCode,
    alarm_code: input.alarmCode,
    neighbour_name: input.neighbourName,
    neighbour_phone: input.neighbourPhone,
    notes: input.notes,
  };
}

export function assetColumnsFrom(input: AssetInput) {
  return {
    type: input.type,
    make_model: input.makeModel,
    installed_year: input.installedYear,
    warranty_until: input.warrantyUntil,
    last_service_on: input.lastServiceOn,
    notes: input.notes,
  };
}

export function inspectionColumnsFrom(input: InspectionInput) {
  return {
    inspected_on: input.inspectedOn,
    installations: input.installations,
    meters: input.meters,
    risks: input.risks,
    notes: input.notes,
  };
}

/** A reading in the form's Bosnian number format (85.5 → "85,5"). */
const readingText = (value: number | null | undefined) =>
  value === null || value === undefined ? "" : String(value).replace(".", ",");

/** Form field values for the general part of a draft inspection. */
export function inspectionFormValues(row: InspectionRow): Record<string, string> {
  const i = row.installations;
  const m = row.meters;
  return {
    inspectedOn: row.inspected_on ?? "",
    electricityState: i.electricity?.state ?? "",
    electricityNote: i.electricity?.note ?? "",
    waterState: i.water?.state ?? "",
    waterNote: i.water?.note ?? "",
    heatingState: i.heating?.state ?? "",
    heatingNote: i.heating?.note ?? "",
    gasState: i.gas?.state ?? "",
    gasNote: i.gas?.note ?? "",
    electricityMeter: m.electricity?.meterNumber ?? "",
    electricityReading: readingText(m.electricity?.reading),
    waterMeter: m.water?.meterNumber ?? "",
    waterReading: readingText(m.water?.reading),
    gasMeter: m.gas?.meterNumber ?? "",
    gasReading: readingText(m.gas?.reading),
    risks: row.risks ?? "",
    notes: row.notes ?? "",
  };
}

export type MeterRow = {
  id: string;
  meter_type: MeterType;
  label: string;
  serial_number: string | null;
  unit: MeterUnit;
  active: boolean;
};

/** Meters of a property (readings at visits, FA-26); inactive ones last. */
export async function listMeters(propertyId: string): Promise<MeterRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("meter")
    .select("id, meter_type, label, serial_number, unit, active")
    .eq("property_id", propertyId)
    .is("deleted_at", null)
    .order("active", { ascending: false })
    .order("label");
  if (error) {
    console.error("Meter list failed", error.message);
    return [];
  }
  return (data ?? []) as MeterRow[];
}
