import { z } from "zod";
import { formDate } from "./date-input";
import {
  blankToNull,
  decimal,
  enumWithDefault,
  integer,
  optional,
  phone,
  requiredText,
  text,
} from "./fields";

/** Properties, rooms, equipment and the initial inspection (docs/fsd.md §5 C, §8). */
export const propertyTypes = ["house", "apartment", "holiday_home", "other"] as const;
export type PropertyType = (typeof propertyTypes)[number];

export const propertyStatuses = ["active", "inactive"] as const;
export type PropertyStatus = (typeof propertyStatuses)[number];

export const propertyFeatures = [
  "garden",
  "pool",
  "boiler_room",
  "garage",
  "basement",
  "fireplace",
  "solar_panels",
] as const;
export type PropertyFeature = (typeof propertyFeatures)[number];

export const assetTypes = [
  "boiler",
  "air_conditioner",
  "furnace",
  "heat_pump",
  "water_heater",
  "other",
] as const;
export type AssetType = (typeof assetTypes)[number];

export const installationKinds = ["electricity", "water", "heating", "gas"] as const;
export type InstallationKind = (typeof installationKinds)[number];
/** "none": the property has no such installation. */
export const installationStates = ["ok", "attention", "defect", "none"] as const;
export type InstallationState = (typeof installationStates)[number];

export const meterTypes = ["electricity", "water", "gas"] as const;
export type MeterType = (typeof meterTypes)[number];

export const roomConditions = ["good", "attention", "defect"] as const;
export type RoomCondition = (typeof roomConditions)[number];

export const inspectionStatuses = ["draft", "completed"] as const;
export type InspectionStatus = (typeof inspectionStatuses)[number];

/** Private Supabase Storage bucket for inspection photos (created by `pnpm storage:setup`). */
export const photoBucket = "property-photos";
/** What the bucket accepts (the database check allows the same); the portal always uploads JPEG. */
export const photoBucketContentTypes = ["image/jpeg", "image/png", "image/webp"] as const;
/** Photos: the browser uploads a JPEG of at most 1600 px (FA-22); the bucket allows 10 MB. */
export const photoContentTypes = ["image/jpeg"] as const;
export const photoMaxBytes = 10 * 1024 * 1024;
export const photoMaxEdge = 1600;

/**
 * "45.1456, 17.2551" or "45.1456 17.2551" as copied from a map; six decimals (~10 cm). Blank is
 * null. Also the office location (Postavke > Teren).
 */
export const gpsInputSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .transform((value, ctx) => {
      const match = /^(-?[0-9]{1,2}(?:\.[0-9]+)?)\s*[,\s]\s*(-?[0-9]{1,3}(?:\.[0-9]+)?)$/.exec(
        value,
      );
      const latitude = match ? Number(match[1]) : NaN;
      const longitude = match ? Number(match[2]) : NaN;
      if (!match || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        ctx.addIssue({ code: "custom", message: "invalid" });
        return z.NEVER;
      }
      const round = (n: number) => Math.round(n * 1e6) / 1e6;
      return { latitude: round(latitude), longitude: round(longitude) };
    })
    .nullable(),
);

const features = z.preprocess(
  (value) => (value == null || value === "" ? [] : Array.isArray(value) ? value : [value]),
  z
    .array(z.enum(propertyFeatures, { error: "invalid" }), { error: "invalid" })
    .transform((list) => [...new Set(list)]),
);

export const propertyInputSchema = z
  .object({
    customerId: z.uuid({ error: "invalid" }),
    name: requiredText(120),
    street: requiredText(200),
    postalCode: optional(text(20)),
    city: requiredText(100),
    areaId: optional(z.uuid({ error: "invalid" })),
    gps: gpsInputSchema,
    type: enumWithDefault(propertyTypes, "house"),
    livingAreaM2: optional(integer(1, 100_000)),
    plotAreaM2: optional(integer(1, 10_000_000)),
    features,
    status: enumWithDefault(propertyStatuses, "active"),
    notes: optional(text(2000)),
  })
  .transform(({ gps: coordinates, ...rest }) => ({
    customerId: rest.customerId,
    name: rest.name,
    street: rest.street,
    postalCode: rest.postalCode,
    city: rest.city,
    areaId: rest.areaId,
    latitude: coordinates?.latitude ?? null,
    longitude: coordinates?.longitude ?? null,
    type: rest.type,
    livingAreaM2: rest.livingAreaM2,
    plotAreaM2: rest.plotAreaM2,
    features: rest.features,
    status: rest.status,
    notes: rest.notes,
  }));
export type PropertyInput = z.output<typeof propertyInputSchema>;

/** Access details (AP-20): visible to office staff only (§12). */
export const accessInputSchema = z.object({
  keyLocation: optional(text(200)),
  doorCode: optional(text(50)),
  alarmCode: optional(text(50)),
  neighbourName: optional(text(200)),
  neighbourPhone: optional(phone),
  notes: optional(text(2000)),
});
export type AccessInput = z.output<typeof accessInputSchema>;

export const roomInputSchema = z.object({ name: requiredText(80) });

export const assetInputSchema = z.object({
  type: z.enum(assetTypes, { error: "invalid" }),
  makeModel: optional(text(120)),
  installedYear: optional(integer(1900, 2100)),
  warrantyUntil: optional(formDate),
  lastServiceOn: optional(formDate),
  notes: optional(text(1000)),
});
export type AssetInput = z.output<typeof assetInputSchema>;

const installationState = optional(z.enum(installationStates, { error: "invalid" }));
const note = optional(text(1000));
const reading = optional(decimal(0, 1_000_000_000));
const meterNumber = optional(text(50));

/** General part of the initial inspection (AP-21). A draft may be saved incomplete. */
export const inspectionInputSchema = z
  .object({
    inspectedOn: optional(formDate),
    electricityState: installationState,
    electricityNote: note,
    waterState: installationState,
    waterNote: note,
    heatingState: installationState,
    heatingNote: note,
    gasState: installationState,
    gasNote: note,
    electricityMeter: meterNumber,
    electricityReading: reading,
    waterMeter: meterNumber,
    waterReading: reading,
    gasMeter: meterNumber,
    gasReading: reading,
    risks: optional(text(2000)),
    notes: optional(text(2000)),
  })
  .transform((v) => ({
    inspectedOn: v.inspectedOn,
    installations: {
      electricity: { state: v.electricityState, note: v.electricityNote },
      water: { state: v.waterState, note: v.waterNote },
      heating: { state: v.heatingState, note: v.heatingNote },
      gas: { state: v.gasState, note: v.gasNote },
    },
    meters: {
      electricity: { meterNumber: v.electricityMeter, reading: v.electricityReading },
      water: { meterNumber: v.waterMeter, reading: v.waterReading },
      gas: { meterNumber: v.gasMeter, reading: v.gasReading },
    },
    risks: v.risks,
    notes: v.notes,
  }));
export type InspectionInput = z.output<typeof inspectionInputSchema>;
export type Installations = InspectionInput["installations"];
export type Meters = InspectionInput["meters"];

export const roomInspectionInputSchema = z.object({
  condition: optional(z.enum(roomConditions, { error: "invalid" })),
  note: optional(text(1000)),
});

/** A correction below a completed inspection; the original stays unchanged. */
export const addendumInputSchema = z.object({ text: requiredText(2000) });
