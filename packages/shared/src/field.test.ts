import { describe, expect, it } from "vitest";
import {
  fieldAccessSchema,
  fieldListQuerySchema,
  fieldOrderDetailSchema,
  fieldOrderListSchema,
  groupFieldOrders,
  localDate,
  fieldHistorySchema,
  meSchema,
  passwordChangeBodySchema,
  profileUpdateBodySchema,
  phoneNumberSchema,
  urgentCallBodySchema,
  type FieldOrderSummary,
} from "./field";

const property = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Kuća Babić",
  street: "Vidovdanska 1",
  city: "Gradiška",
  latitude: null,
  longitude: null,
};

let n = 0;
const order = (
  windowFrom: string | null,
  status: FieldOrderSummary["status"] = "scheduled",
): FieldOrderSummary => {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    type: "visit",
    status,
    priority: "normal",
    windowFrom,
    windowTo: windowFrom
      ? new Date(new Date(windowFrom).getTime() + 3_600_000).toISOString()
      : null,
    property,
    updatedAt: "2026-12-01T10:00:00.000Z",
  };
};

describe("localDate: the local day in Sarajevo", () => {
  it("follows the local midnight, not UTC (winter: UTC+1)", () => {
    expect(localDate(new Date("2026-12-09T22:59:00Z"))).toBe("2026-12-09");
    expect(localDate(new Date("2026-12-09T23:00:00Z"))).toBe("2026-12-10");
  });

  it("in summer the local midnight is 22:00 UTC", () => {
    expect(localDate(new Date("2027-07-01T21:59:00Z"))).toBe("2027-07-01");
    expect(localDate(new Date("2027-07-01T22:00:00Z"))).toBe("2027-07-02");
  });
});

describe("groupFieldOrders: Moji nalozi", () => {
  const today = "2026-12-09";

  it("puts orders in progress (any day) and overdue scheduled orders first", () => {
    const running = order("2026-12-06T08:00:00Z", "in_progress");
    const overdue = order("2026-12-08T08:00:00Z");
    const todays = order("2026-12-09T08:00:00Z");
    const groups = groupFieldOrders([todays, overdue, running], today);
    expect(groups.current.map((o) => o.id)).toEqual([running.id, overdue.id]);
    expect(groups.today.map((o) => o.id)).toEqual([todays.id]);
  });

  it("today: scheduled and completed orders of the local day, by start time", () => {
    const late = order("2026-12-09T15:00:00Z");
    const early = order("2026-12-09T06:00:00Z");
    const done = order("2026-12-09T10:00:00Z", "completed");
    const groups = groupFieldOrders([late, done, early], today);
    expect(groups.today.map((o) => o.id)).toEqual([early.id, done.id, late.id]);
  });

  it("the next 7 days grouped by local day; later days and older completed orders are left out", () => {
    const tomorrowLate = order("2026-12-10T14:00:00Z");
    const tomorrowEarly = order("2026-12-10T07:00:00Z");
    const inSeven = order("2026-12-16T09:00:00Z");
    const inEight = order("2026-12-17T09:00:00Z");
    const oldDone = order("2026-12-08T09:00:00Z", "completed");
    const groups = groupFieldOrders(
      [inEight, inSeven, tomorrowLate, oldDone, tomorrowEarly],
      today,
    );
    expect(groups.upcoming).toEqual([
      { date: "2026-12-10", orders: [tomorrowEarly, tomorrowLate] },
      { date: "2026-12-16", orders: [inSeven] },
    ]);
    expect(groups.current).toEqual([]);
    expect(groups.today).toEqual([]);
  });

  it("an order at 00:30 local belongs to that local day, also on the night clocks change", () => {
    // 23:30 UTC on 9 December is 00:30 on the 10th in Sarajevo (UTC+1).
    const afterMidnight = order("2026-12-09T23:30:00Z");
    expect(groupFieldOrders([afterMidnight], today).upcoming[0]?.date).toBe("2026-12-10");
    // Summer time starts on 28 March 2027 at 02:00 local; 00:30 local is still UTC+1.
    const dstNight = order("2027-03-27T23:30:00Z");
    expect(groupFieldOrders([dstNight], "2027-03-27").upcoming[0]?.date).toBe("2027-03-28");
  });

  it("a scheduled order without a window goes first, so it is not lost", () => {
    const noWindow = order(null);
    expect(groupFieldOrders([noWindow], today).current).toEqual([noWindow]);
  });
});

describe("fieldListQuerySchema", () => {
  it("defaults to today and the next 7 days", () => {
    expect(fieldListQuerySchema("2026-12-09").parse({})).toEqual({
      from: "2026-12-09",
      to: "2026-12-16",
    });
  });

  it("accepts a range of up to 31 days, refuses invalid or reversed dates", () => {
    const schema = fieldListQuerySchema("2026-12-09");
    expect(schema.parse({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(schema.safeParse({ from: "2026-12-01", to: "2027-01-02" }).success).toBe(false);
    expect(schema.safeParse({ from: "2026-12-10", to: "2026-12-09" }).success).toBe(false);
    expect(schema.safeParse({ from: "2026-02-30", to: "2026-03-01" }).success).toBe(false);
    expect(schema.safeParse({ from: "9.12.2026" }).success).toBe(false);
  });
});

describe("response schemas (the app validates every response)", () => {
  const detail = {
    ...order("2026-12-09T08:00:00Z"),
    description: "Provjetriti sve prostorije.",
    property: {
      ...property,
      postalCode: "78400",
      latitude: 45.1449,
      longitude: 17.2551,
      type: "house",
      features: ["boiler_room", "garden"],
      notes: null,
    },
    rooms: [{ id: "00000000-0000-4000-8000-0000000000a1", name: "Kuhinja" }],
    checklist: [
      {
        id: "00000000-0000-4000-8000-0000000000b1",
        text: "Provjeriti vlagu",
        photoRequired: false,
        perRoom: true,
      },
    ],
    meters: [
      {
        id: "00000000-0000-4000-8000-0000000000c1",
        meterType: "electricity",
        label: "Struja VT",
        unit: "kWh",
        serialNumber: null,
        history: [
          { value: 1234.5, readAt: "2026-11-09T08:00:00Z" },
          { value: 1100, readAt: "2026-10-09T08:00:00Z" },
        ],
      },
    ],
    hasAccessDetails: true,
  };

  it("accept what the API sends", () => {
    expect(
      fieldOrderListSchema.parse({ orders: [order("2026-12-09T08:00:00Z")] }).orders,
    ).toHaveLength(1);
    expect(fieldOrderDetailSchema.parse(detail).hasAccessDetails).toBe(true);
    // FA-26: at most the last two readings per meter.
    const [meter] = detail.meters;
    const three = {
      ...meter,
      history: [...meter!.history, { value: 1, readAt: "2026-09-09T08:00:00Z" }],
    };
    expect(fieldOrderDetailSchema.safeParse({ ...detail, meters: [three] }).success).toBe(false);
    expect(
      fieldOrderDetailSchema.safeParse({ ...detail, meters: [{ ...meter, history: undefined }] })
        .success,
    ).toBe(false);
    expect(
      fieldAccessSchema.parse({
        keyLocation: "Kod komšije",
        doorCode: "4711",
        alarmCode: null,
        neighbourName: "Marko",
        neighbourPhone: "+387 65 000 000",
        notes: null,
      }).doorCode,
    ).toBe("4711");
    expect(
      meSchema.parse({
        id: property.id,
        fullName: "Tehničar",
        email: "t@example.com",
        role: "technician",
        tenantId: property.id,
      }).role,
    ).toBe("technician");
  });

  it("the order detail carries no access details, only whether they exist", () => {
    const withCodes = { ...detail, access: { doorCode: "4711" } };
    expect("access" in fieldOrderDetailSchema.parse(withCodes)).toBe(false);
    expect(
      fieldOrderDetailSchema.safeParse({ ...detail, hasAccessDetails: undefined }).success,
    ).toBe(false);
  });

  it("refuse a response that drifted from the contract", () => {
    expect(
      fieldOrderListSchema.safeParse({ orders: [{ ...order(null), status: "lost" }] }).success,
    ).toBe(false);
    expect(fieldOrderDetailSchema.safeParse({ ...detail, rooms: "Kuhinja" }).success).toBe(false);
  });
});

describe("field app PR 4", () => {
  const id = "7b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

  it("me carries the office's phone numbers; a copy saved before PR 4 reads as none", () => {
    const base = { id, fullName: "T", email: null, role: "technician", tenantId: id };
    expect(meSchema.parse({ ...base, phones: { office: "+387 51 123 456" } }).phones).toEqual({
      office: "+387 51 123 456",
    });
    expect(meSchema.parse(base).phones).toEqual({ office: null });
    expect(meSchema.parse({ ...base, phones: {} }).phones).toEqual({ office: null });
  });

  it("a phone number: 6–15 digits, may start with +, spaces ( ) / - allowed; trimmed", () => {
    for (const [input, output] of [
      ["  +387 51 123-456 ", "+387 51 123-456"],
      ["051/123 456", "051/123 456"],
      ["(051) 123 456", "(051) 123 456"],
    ]) {
      expect(phoneNumberSchema.parse(input)).toBe(output);
    }
    for (const bad of [
      "123",
      "telefon",
      "+387 51 123 456 789 012 345 678",
      "<b>051 123</b>",
      "+-051",
    ]) {
      expect(phoneNumberSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("recent visits: findings and readings only", () => {
    const visit = {
      id,
      type: "visit",
      completedAt: "2029-12-10T08:00:00+00:00",
      findings: [
        {
          itemLabel: "Provjeriti vlagu",
          roomName: "Kuhinja",
          result: "issue",
          note: "Vlaga",
          urgency: "high",
          resolvedOnSite: false,
        },
      ],
      readings: [
        {
          meterId: id,
          label: "Voda",
          meterType: "water",
          unit: "m3",
          value: 110,
          readAt: "2029-12-10T08:00:00+00:00",
          warning: null,
        },
      ],
    };
    const parsed = fieldHistorySchema.parse({ visits: [{ ...visit, ownerNote: "x", price: 1 }] });
    expect(Object.keys(parsed.visits[0]!).sort()).toEqual([
      "completedAt",
      "findings",
      "id",
      "readings",
      "type",
    ]);
    expect(fieldHistorySchema.safeParse({ visits: [visit, visit, visit, visit] }).success).toBe(
      false,
    );
  });

  it("the urgent call: which answer, and when the technician tapped call", () => {
    expect(
      urgentCallBodySchema.parse({ itemId: id, roomId: null, calledAt: "2030-01-10T07:42:00Z" }),
    ).toEqual({ itemId: id, roomId: null, calledAt: "2030-01-10T07:42:00Z" });
    expect(urgentCallBodySchema.safeParse({ itemId: id, calledAt: "jučer" }).success).toBe(false);
  });
});

describe("the own profile and password (technician profile, migration 0034)", () => {
  it("a profile change takes only the fields given, trimmed; an empty phone clears it", () => {
    expect(profileUpdateBodySchema.parse({ fullName: "  Ana  " })).toEqual({ fullName: "Ana" });
    expect(profileUpdateBodySchema.parse({ phone: "" })).toEqual({ phone: null });
    expect(profileUpdateBodySchema.parse({ phone: null, appLanguage: null })).toEqual({
      phone: null,
      appLanguage: null,
    });
    expect(profileUpdateBodySchema.parse({ phone: " +387 65 123 456 " })).toEqual({
      phone: "+387 65 123 456",
    });
    expect(profileUpdateBodySchema.parse({ pushEnabled: false, appLanguage: "de" })).toEqual({
      pushEnabled: false,
      appLanguage: "de",
    });
  });

  it("refuses nothing to change, unknown fields and bad values", () => {
    for (const body of [
      {},
      { role: "admin" },
      { fullName: " " },
      { fullName: "x".repeat(101) },
      { phone: "12345" },
      { phone: "call me" },
      { appLanguage: "fr" },
      { pushEnabled: "no" },
    ]) {
      expect(profileUpdateBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it("a new password has 12 to 72 characters; nothing else is accepted", () => {
    const ok = { currentPassword: "old", newPassword: "x".repeat(12) };
    expect(passwordChangeBodySchema.parse(ok)).toEqual(ok);
    expect(passwordChangeBodySchema.safeParse({ ...ok, newPassword: "x".repeat(11) }).success).toBe(
      false,
    );
    expect(passwordChangeBodySchema.safeParse({ ...ok, newPassword: "x".repeat(73) }).success).toBe(
      false,
    );
    expect(passwordChangeBodySchema.safeParse({ ...ok, currentPassword: "" }).success).toBe(false);
    expect(passwordChangeBodySchema.safeParse({ ...ok, userId: "x" }).success).toBe(false);
  });

  it("an older saved profile reads with the defaults", () => {
    const me = meSchema.parse({
      id: property.id,
      fullName: "Tehničar",
      email: null,
      role: "technician",
      tenantId: property.id,
    });
    expect(me).toMatchObject({ phone: null, appLanguage: null, pushEnabled: true });
  });
});
