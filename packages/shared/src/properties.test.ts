import { describe, expect, it } from "vitest";
import { fieldErrors } from "./fields";
import {
  accessInputSchema,
  addendumInputSchema,
  assetInputSchema,
  inspectionInputSchema,
  propertyInputSchema,
  roomInputSchema,
  roomInspectionInputSchema,
} from "./properties";

const customerId = "00000000-0000-4000-8000-000000000031";
const minimal = { customerId, name: "Kuća Jovanović", street: "Vidovdanska 12", city: "Gradiška" };

const errorsOf = (result: { success: boolean; error?: unknown }) =>
  result.success ? {} : fieldErrors(result.error as Parameters<typeof fieldErrors>[0]);

describe("propertyInputSchema (AP-20)", () => {
  it("accepts a property with name, street and city and fills defaults", () => {
    expect(propertyInputSchema.parse(minimal)).toEqual({
      customerId,
      name: "Kuća Jovanović",
      street: "Vidovdanska 12",
      postalCode: null,
      city: "Gradiška",
      areaId: null,
      latitude: null,
      longitude: null,
      type: "house",
      livingAreaM2: null,
      plotAreaM2: null,
      features: [],
      status: "active",
      notes: null,
    });
  });

  it("reads GPS pasted from a map as 'latitude, longitude'", () => {
    const parsed = propertyInputSchema.parse({ ...minimal, gps: " 45.1456789, 17.2551234 " });
    expect(parsed.latitude).toBe(45.145679);
    expect(parsed.longitude).toBe(17.255123);
    expect(propertyInputSchema.parse({ ...minimal, gps: "45.1 17.2" })).toMatchObject({
      latitude: 45.1,
      longitude: 17.2,
    });
  });

  it("rejects GPS that is not two coordinates in range", () => {
    for (const gps of ["45.1", "abc, def", "91, 17", "45, 181", "45,1, 17,2"]) {
      expect(errorsOf(propertyInputSchema.safeParse({ ...minimal, gps }))).toEqual({
        gps: "invalid",
      });
    }
  });

  it("reads sizes, features and status", () => {
    const parsed = propertyInputSchema.parse({
      ...minimal,
      type: "holiday_home",
      livingAreaM2: "140",
      plotAreaM2: "1.200",
      features: ["garden", "boiler_room", "garden"],
      status: "inactive",
      areaId: "00000000-0000-4000-8000-000000000101",
      postalCode: "78400",
    });
    expect(parsed).toMatchObject({
      type: "holiday_home",
      livingAreaM2: 140,
      plotAreaM2: 1200,
      features: ["garden", "boiler_room"],
      status: "inactive",
      areaId: "00000000-0000-4000-8000-000000000101",
      postalCode: "78400",
    });
    expect(propertyInputSchema.parse({ ...minimal, features: "pool" }).features).toEqual(["pool"]);
  });

  it("reports invalid fields", () => {
    expect(
      errorsOf(
        propertyInputSchema.safeParse({
          customerId: "nope",
          name: "",
          street: "",
          city: "",
          type: "castle",
          livingAreaM2: "-5",
          plotAreaM2: "lots",
          features: ["helipad"],
          areaId: "Laktaši",
        }),
      ),
    ).toEqual({
      customerId: "invalid",
      name: "required",
      street: "required",
      city: "required",
      type: "invalid",
      livingAreaM2: "outOfRange",
      plotAreaM2: "invalidNumber",
      features: "invalid",
      areaId: "invalid",
    });
  });
});

describe("accessInputSchema (AP-20 access)", () => {
  it("keeps what is entered and turns the rest into null", () => {
    expect(
      accessInputSchema.parse({
        keyLocation: "Ured, ormar A, K-017",
        doorCode: " 4711 ",
        neighbourPhone: "",
      }),
    ).toEqual({
      keyLocation: "Ured, ormar A, K-017",
      doorCode: "4711",
      alarmCode: null,
      neighbourName: null,
      neighbourPhone: null,
      notes: null,
    });
  });

  it("checks the neighbour's phone", () => {
    expect(errorsOf(accessInputSchema.safeParse({ neighbourPhone: "neighbour" }))).toEqual({
      neighbourPhone: "invalidPhone",
    });
  });
});

describe("roomInputSchema", () => {
  it("requires a short name", () => {
    expect(roomInputSchema.parse({ name: " Kotlovnica " })).toEqual({ name: "Kotlovnica" });
    expect(errorsOf(roomInputSchema.safeParse({ name: "" }))).toEqual({ name: "required" });
    expect(errorsOf(roomInputSchema.safeParse({ name: "x".repeat(81) }))).toEqual({
      name: "tooLong",
    });
  });
});

describe("assetInputSchema (AP-22)", () => {
  it("accepts equipment with year, warranty and last service", () => {
    expect(
      assetInputSchema.parse({
        type: "boiler",
        makeModel: "Vaillant ecoTEC plus",
        installedYear: "2019",
        warrantyUntil: "2027-05-31",
        lastServiceOn: "2026-10-02",
        notes: "",
      }),
    ).toEqual({
      type: "boiler",
      makeModel: "Vaillant ecoTEC plus",
      installedYear: 2019,
      warrantyUntil: "2027-05-31",
      lastServiceOn: "2026-10-02",
      notes: null,
    });
  });

  it("rejects impossible dates and years", () => {
    expect(
      errorsOf(
        assetInputSchema.safeParse({
          type: "",
          installedYear: "1850",
          warrantyUntil: "2027-02-30",
          lastServiceOn: "10/02/2026",
        }),
      ),
    ).toEqual({
      type: "invalid",
      installedYear: "outOfRange",
      warrantyUntil: "invalidDate",
      lastServiceOn: "invalidDate",
    });
  });
});

describe("inspectionInputSchema (AP-21)", () => {
  it("groups installations and meters", () => {
    expect(
      inspectionInputSchema.parse({
        inspectedOn: "2026-12-07",
        electricityState: "ok",
        electricityNote: "",
        waterState: "attention",
        waterNote: "Slavina u kupatilu kaplje",
        heatingState: "",
        gasState: "none",
        electricityMeter: "12345678",
        electricityReading: "18.432,5",
        waterReading: "1205",
        gasMeter: "",
        gasReading: "",
        risks: "Stablo uz krov",
        notes: "",
      }),
    ).toEqual({
      inspectedOn: "2026-12-07",
      installations: {
        electricity: { state: "ok", note: null },
        water: { state: "attention", note: "Slavina u kupatilu kaplje" },
        heating: { state: null, note: null },
        gas: { state: "none", note: null },
      },
      meters: {
        electricity: { meterNumber: "12345678", reading: 18432.5 },
        water: { meterNumber: null, reading: 1205 },
        gas: { meterNumber: null, reading: null },
      },
      risks: "Stablo uz krov",
      notes: null,
    });
  });

  it("allows saving an empty draft", () => {
    expect(inspectionInputSchema.parse({}).inspectedOn).toBeNull();
  });

  it("reads the portal's dd.mm.yyyy dates", () => {
    expect(inspectionInputSchema.parse({ inspectedOn: "7.12.2026" }).inspectedOn).toBe(
      "2026-12-07",
    );
    expect(assetInputSchema.parse({ type: "boiler", warrantyUntil: "31.05.2027" })).toMatchObject({
      warrantyUntil: "2027-05-31",
    });
  });

  it("reports invalid states, readings and dates", () => {
    expect(
      errorsOf(
        inspectionInputSchema.safeParse({
          inspectedOn: "yesterday",
          heatingState: "broken",
          waterReading: "-3",
          gasReading: "a lot",
        }),
      ),
    ).toEqual({
      inspectedOn: "invalidDate",
      heatingState: "invalid",
      waterReading: "outOfRange",
      gasReading: "invalidNumber",
    });
  });
});

describe("roomInspectionInputSchema and addendumInputSchema", () => {
  it("records a room's condition and note", () => {
    expect(roomInspectionInputSchema.parse({ condition: "defect", note: "Vlaga na zidu" })).toEqual(
      {
        condition: "defect",
        note: "Vlaga na zidu",
      },
    );
    expect(roomInspectionInputSchema.parse({ condition: "" })).toEqual({
      condition: null,
      note: null,
    });
    expect(errorsOf(roomInspectionInputSchema.safeParse({ condition: "awful" }))).toEqual({
      condition: "invalid",
    });
  });

  it("requires the addendum text", () => {
    expect(addendumInputSchema.parse({ text: " Brojilo vode je zamijenjeno 10.12. " })).toEqual({
      text: "Brojilo vode je zamijenjeno 10.12.",
    });
    expect(errorsOf(addendumInputSchema.safeParse({ text: " " }))).toEqual({ text: "required" });
  });
});
