import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const {
  assertMayReadAccess,
  assertMayUseFieldApi,
  getFieldAccess,
  getFieldHistory,
  getFieldOrder,
  getMe,
  listFieldOrders,
} = await import("./api");

const tenant = "00000000-0000-4000-8000-000000000001";
const me = "00000000-0000-4000-8000-000000000002";
const order = "00000000-0000-4000-8000-000000000003";
const property = "00000000-0000-4000-8000-000000000004";

const session = (overrides: Partial<Session>): Session => ({
  userId: me,
  email: null,
  tenantId: tenant,
  staffRole: "technician",
  aal: "aal2",
  ...overrides,
});

type Result = { data: unknown; error: { code?: string; message: string } | null };
type Call = { table: string; steps: [string, unknown[]][] };

/**
 * A user-token client: every query records its builder calls and resolves with the result set
 * for its table (or rpc name). It never has a service role.
 */
function userClient(results: Record<string, Result>) {
  const calls: Call[] = [];
  const query = (table: string) => {
    const call: Call = { table, steps: [] };
    calls.push(call);
    const result = () => results[table] ?? { data: null, error: null };
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, property) {
          if (property === "then") {
            return (resolve: (value: unknown) => unknown) =>
              Promise.resolve(result()).then(resolve);
          }
          if (property === "maybeSingle") {
            return () => {
              call.steps.push(["maybeSingle", []]);
              const r = result();
              return Promise.resolve({
                ...r,
                data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data,
              });
            };
          }
          return (...args: unknown[]) => {
            call.steps.push([String(property), args]);
            return builder;
          };
        },
      },
    );
    return builder;
  };
  const client = {
    from: (table: string) => query(table),
    rpc: (name: string, args: unknown) => {
      calls.push({ table: `rpc:${name}`, steps: [["args", [args]]] });
      return Promise.resolve(results[`rpc:${name}`] ?? { data: null, error: null });
    },
  };
  return { client: client as never, calls };
}

const step = (call: Call | undefined, name: string) =>
  call?.steps.filter(([n]) => n === name).map(([, args]) => args);

describe("who may use the field API", () => {
  it("technicians and office staff with two-factor login", () => {
    for (const role of ["technician", "admin", "dispatcher"] as const) {
      expect(() => assertMayUseFieldApi(session({ staffRole: role }))).not.toThrow();
    }
  });

  it("never without two-factor login, owners and members, or without a tenant", () => {
    expect(() => assertMayUseFieldApi(session({ aal: "aal1" }))).toThrow(/Two-factor/);
    expect(() => assertMayUseFieldApi(session({ staffRole: null }))).toThrow(/Not allowed/);
    expect(() => assertMayUseFieldApi(session({ tenantId: null }))).toThrow(/Not allowed/);
  });

  it("access details: technicians only (the database checks the order is theirs and open)", () => {
    expect(() => assertMayReadAccess(session({}))).not.toThrow();
    expect(() => assertMayReadAccess(session({ staffRole: "dispatcher" }))).toThrow(/Not allowed/);
    expect(() => assertMayReadAccess(session({ staffRole: "admin" }))).toThrow(/Not allowed/);
    expect(() => assertMayReadAccess(session({ aal: "aal1" }))).toThrow(/Two-factor/);
  });
});

describe("GET /me", () => {
  it("the caller's own profile", async () => {
    const { client, calls } = userClient({
      profiles: {
        data: [
          {
            id: me,
            full_name: "Tehničar",
            email: "t@example.com",
            role: "technician",
            tenant_id: tenant,
            phone: "065 123 456",
            app_language: "de",
            push_enabled: false,
          },
        ],
        error: null,
      },
      "rpc:tenant_phones": { data: { office: "+387 51 000 000" }, error: null },
      // numeric values come back as JSON numbers inside jsonb
      "rpc:office_location": { data: { latitude: 45.1449, longitude: 17.2545 }, error: null },
    });
    expect(await getMe({ supabase: client, session: session({}) })).toEqual({
      id: me,
      fullName: "Tehničar",
      email: "t@example.com",
      role: "technician",
      tenantId: tenant,
      phones: { office: "+387 51 000 000" },
      phone: "065 123 456",
      appLanguage: "de",
      pushEnabled: false,
      officeLocation: { latitude: 45.1449, longitude: 17.2545 },
    });
    expect(step(calls[0], "eq")).toEqual([["id", me]]);
    expect(calls[1]).toEqual({ table: "rpc:tenant_phones", steps: [["args", [undefined]]] });
    expect(calls[2]).toEqual({ table: "rpc:office_location", steps: [["args", [undefined]]] });
  });

  it("no office location, or one that does not pass the rule: null, never an error", async () => {
    for (const location of [null, { latitude: 95, longitude: 17 }, { latitude: 45 }, "x"]) {
      const { client } = userClient({
        profiles: {
          data: [{ id: me, full_name: "T", email: null, role: "technician", tenant_id: tenant }],
          error: null,
        },
        "rpc:office_location": { data: location, error: null },
      });
      expect((await getMe({ supabase: client, session: session({}) })).officeLocation).toBeNull();
    }
  });

  it("a failed office location read is a service error", async () => {
    const { client } = userClient({
      profiles: {
        data: [{ id: me, full_name: "T", email: null, role: "technician", tenant_id: tenant }],
        error: null,
      },
      "rpc:office_location": { data: null, error: { code: "XX000", message: "boom" } },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getMe({ supabase: client, session: session({}) })).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("no office number set, or none readable (not staff): null, never an error", async () => {
    for (const phones of [{}, null, { office: "not a number" }]) {
      const { client } = userClient({
        profiles: {
          data: [{ id: me, full_name: "T", email: null, role: "technician", tenant_id: tenant }],
          error: null,
        },
        "rpc:tenant_phones": { data: phones, error: null },
      });
      expect((await getMe({ supabase: client, session: session({}) })).phones).toEqual({
        office: null,
      });
    }
  });

  it("a failed phone read is a service error", async () => {
    const { client } = userClient({
      profiles: {
        data: [{ id: me, full_name: "T", email: null, role: "technician", tenant_id: tenant }],
        error: null,
      },
      "rpc:tenant_phones": { data: null, error: { code: "XX000", message: "boom" } },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getMe({ supabase: client, session: session({}) })).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("a removed profile (hidden by RLS) has no access", async () => {
    const { client } = userClient({ profiles: { data: [], error: null } });
    await expect(getMe({ supabase: client, session: session({}) })).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});

const row = (overrides: Record<string, unknown> = {}) => ({
  id: order,
  type: "visit",
  status: "scheduled",
  priority: "normal",
  window_from: "2026-12-09T07:00:00+00:00",
  window_to: "2026-12-09T09:00:00+00:00",
  updated_at: "2026-12-08T10:00:00.123456+00:00",
  // PostgREST sends numeric columns as strings.
  property: {
    id: property,
    name: "Kuća Babić",
    street: "Vidovdanska 1",
    city: "Gradiška",
    latitude: "45.144900",
    longitude: "17.254500",
  },
  ...overrides,
});

describe("GET /work-orders", () => {
  it("asks only for the caller's own orders, local days converted to UTC", async () => {
    const { client, calls } = userClient({ work_order: { data: [row()], error: null } });
    const list = await listFieldOrders(
      client,
      me,
      { from: "2026-12-09", to: "2026-12-16" },
      "2026-12-09",
    );
    expect(list.orders).toEqual([
      {
        id: order,
        type: "visit",
        status: "scheduled",
        priority: "normal",
        windowFrom: "2026-12-09T07:00:00.000Z",
        windowTo: "2026-12-09T09:00:00.000Z",
        property: {
          id: property,
          name: "Kuća Babić",
          street: "Vidovdanska 1",
          city: "Gradiška",
          latitude: 45.1449,
          longitude: 17.2545,
        },
        updatedAt: "2026-12-08T10:00:00.123Z",
      },
    ]);
    const call = calls[0];
    expect(step(call, "eq")).toEqual([["technician_id", me]]);
    expect(step(call, "is")).toEqual([["deleted_at", null]]);
    // Sarajevo is UTC+1 in December: the 9th starts at 23:00 UTC on the 8th, and the range
    // ends when the 17th starts. Overdue: scheduled before today.
    expect(step(call, "or")).toEqual([
      [
        "status.eq.in_progress,and(status.eq.scheduled,window_from.lt.2026-12-08T23:00:00.000Z),and(status.in.(scheduled,completed),window_from.gte.2026-12-08T23:00:00.000Z,window_from.lt.2026-12-16T23:00:00.000Z)",
      ],
    ]);
  });

  it("a later range: its own days, plus what is in progress or overdue as of today", async () => {
    const { client, calls } = userClient({ work_order: { data: [], error: null } });
    await listFieldOrders(client, me, { from: "2026-12-28", to: "2026-12-30" }, "2026-12-09");
    // Not every scheduled order before the 31st: those of the 9th to the 27th are neither
    // overdue nor in the range.
    expect(step(calls[0], "or")).toEqual([
      [
        "status.eq.in_progress,and(status.eq.scheduled,window_from.lt.2026-12-08T23:00:00.000Z),and(status.in.(scheduled,completed),window_from.gte.2026-12-27T23:00:00.000Z,window_from.lt.2026-12-30T23:00:00.000Z)",
      ],
    ]);
  });

  it("a database error is a service error, not an empty list", async () => {
    const { client } = userClient({
      work_order: { data: null, error: { code: "XX000", message: "boom" } },
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      listFieldOrders(client, me, { from: "2026-12-09", to: "2026-12-16" }, "2026-12-09"),
    ).rejects.toMatchObject({ code: "unavailable" });
    spy.mockRestore();
  });
});

describe("GET /work-orders/{id}", () => {
  const detailRow = row({
    description: "Provjetriti sve prostorije.",
    checklist: [{ id: "i1", text: "Provjeriti vlagu", photoRequired: false, perRoom: true }],
    property: {
      id: property,
      name: "Kuća Babić",
      street: "Vidovdanska 1",
      postal_code: "78400",
      city: "Gradiška",
      latitude: "45.144900",
      longitude: "17.255100",
      type: "house",
      features: ["garden"],
      notes: null,
      // Even if a column like this ever came back, it must not reach the response.
      door_code: "4711",
    },
    door_code: "4711",
  });

  it("the order with its property, rooms, checklist and meters; only whether access details exist", async () => {
    const { client, calls } = userClient({
      work_order: { data: [detailRow], error: null },
      room: {
        data: [{ id: "00000000-0000-4000-8000-0000000000a1", name: "Kuhinja" }],
        error: null,
      },
      meter: {
        data: [
          {
            id: "00000000-0000-4000-8000-0000000000c1",
            meter_type: "electricity",
            label: "Struja VT",
            unit: "kWh",
            serial_number: null,
          },
        ],
        error: null,
      },
      "rpc:work_order_has_access_details": { data: true, error: null },
      "rpc:work_order_meter_history": {
        data: [
          {
            meter_id: "00000000-0000-4000-8000-0000000000c1",
            value: "110.000",
            read_at: "2029-12-10T08:00:00+00:00",
          },
          {
            meter_id: "00000000-0000-4000-8000-0000000000c1",
            value: "100.5",
            read_at: "2029-11-10T08:00:00+00:00",
          },
          // A meter that is no longer active on the order is not shown.
          {
            meter_id: "00000000-0000-4000-8000-0000000000c9",
            value: "1",
            read_at: "2029-11-10T08:00:00+00:00",
          },
        ],
        error: null,
      },
    });
    const detail = await getFieldOrder(client, order);
    expect(detail).toMatchObject({
      id: order,
      description: "Provjetriti sve prostorije.",
      property: {
        postalCode: "78400",
        latitude: 45.1449,
        longitude: 17.2551,
        features: ["garden"],
      },
      rooms: [{ name: "Kuhinja" }],
      checklist: [{ id: "i1", perRoom: true }],
      meters: [
        {
          meterType: "electricity",
          label: "Struja VT",
          serialNumber: null,
          // FA-26: the last two readings, newest first, for the warning on the phone.
          history: [
            { value: 110, readAt: "2029-12-10T08:00:00+00:00" },
            { value: 100.5, readAt: "2029-11-10T08:00:00+00:00" },
          ],
        },
      ],
      hasAccessDetails: true,
    });
    expect(
      step(
        calls.find((c) => c.table === "rpc:work_order_meter_history"),
        "args",
      ),
    ).toEqual([[{ p_id: order }]]);
    expect(JSON.stringify(detail)).not.toContain("4711");
    expect(calls.map((c) => c.table)).toEqual([
      "work_order",
      "room",
      "meter",
      "rpc:work_order_has_access_details",
      "rpc:work_order_meter_history",
    ]);
    // The work order query never asks for access details.
    expect(JSON.stringify(step(calls[0], "select"))).not.toMatch(/access|door|alarm|neighbour/);
  });

  it("a failed history read is a service error, not a missing warning", async () => {
    const { client } = userClient({
      work_order: { data: [detailRow], error: null },
      "rpc:work_order_meter_history": { data: null, error: { code: "XX000", message: "boom" } },
    });
    await expect(getFieldOrder(client, order)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("an order the caller cannot see is not found", async () => {
    const { client } = userClient({ work_order: { data: [], error: null } });
    await expect(getFieldOrder(client, order)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("GET /work-orders/{id}/access", () => {
  it("only through work_order_access (which checks and audits), mapped to the app's shape", async () => {
    const { client, calls } = userClient({
      "rpc:work_order_access": {
        data: [
          {
            key_location: "Kod komšije",
            door_code: "4711",
            alarm_code: null,
            neighbour_name: "Marko",
            neighbour_phone: "+387 65 000 000",
            notes: null,
          },
        ],
        error: null,
      },
    });
    expect(await getFieldAccess(client, order)).toEqual({
      keyLocation: "Kod komšije",
      doorCode: "4711",
      alarmCode: null,
      neighbourName: "Marko",
      neighbourPhone: "+387 65 000 000",
      notes: null,
    });
    expect(calls).toEqual([
      { table: "rpc:work_order_access", steps: [["args", [{ p_id: order }]]] },
    ]);
  });

  it("a closed order, someone else's order or no details: not found", async () => {
    for (const message of ["Work order not found", "No access details for this property"]) {
      const { client } = userClient({
        "rpc:work_order_access": { data: null, error: { code: "P0002", message } },
      });
      await expect(getFieldAccess(client, order)).rejects.toMatchObject({
        code: "not_found",
        status: 404,
      });
    }
  });
});

describe("GET /work-orders/{id}/history", () => {
  const meter = "00000000-0000-4000-8000-000000000005";
  const past = "00000000-0000-4000-8000-000000000006";

  it("only through field_recent_visits (which checks the open assignment), checked against the schema", async () => {
    const visits = [
      {
        id: past,
        type: "visit",
        completedAt: "2026-11-10T09:00:00+00:00",
        findings: [
          {
            itemLabel: "Vlaga u podrumu",
            roomName: "Podrum",
            result: "issue",
            note: "Mrlja na zidu",
            urgency: "high",
            resolvedOnSite: false,
          },
        ],
        readings: [
          {
            meterId: meter,
            label: "Struja",
            meterType: "electricity",
            unit: "kWh",
            value: 1234.5,
            readAt: "2026-11-10T08:30:00+00:00",
            warning: null,
          },
        ],
      },
    ];
    const { client, calls } = userClient({
      "rpc:field_recent_visits": { data: visits, error: null },
    });
    expect(await getFieldHistory(client, order)).toEqual({ visits });
    expect(calls).toEqual([
      { table: "rpc:field_recent_visits", steps: [["args", [{ p_id: order }]]] },
    ]);
  });

  it("no earlier visits: an empty list", async () => {
    const { client } = userClient({ "rpc:field_recent_visits": { data: [], error: null } });
    expect(await getFieldHistory(client, order)).toEqual({ visits: [] });
  });

  it("someone else's or a closed order: not found", async () => {
    const { client } = userClient({
      "rpc:field_recent_visits": {
        data: null,
        error: { code: "P0002", message: "Work order not found" },
      },
    });
    await expect(getFieldHistory(client, order)).rejects.toMatchObject({ code: "not_found" });
  });

  it("anything beyond the schema is dropped; more than three visits is an error", async () => {
    const visit = { id: past, type: "visit", completedAt: null, findings: [], readings: [] };
    const extra = userClient({
      "rpc:field_recent_visits": { data: [{ ...visit, price: 100, technician: "X" }], error: null },
    });
    expect(await getFieldHistory(extra.client, order)).toEqual({ visits: [visit] });
    const many = userClient({
      "rpc:field_recent_visits": { data: [visit, visit, visit, visit], error: null },
    });
    await expect(getFieldHistory(many.client, order)).rejects.toThrow();
  });
});
