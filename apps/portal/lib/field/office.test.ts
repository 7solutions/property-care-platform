import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const {
  acknowledgeAlert,
  assertOffice,
  listOpenAlerts,
  readOfficeLocation,
  readTenantPhones,
  saveOfficeLocation,
  saveOfficePhone,
} = await import("./office");

// Field app PR 4: the office's side of an urgent finding (FA-32: "Hitni nalazi" with "Preuzeto")
// and the office phone the app calls. The database decides who may do what (migration 0032,
// tested in packages/db/test/field-completion.test.ts); these check the mapping and that every
// write goes through its checked function, never a table.

const tenant = "00000000-0000-4000-8000-000000000001";
const alert = "00000000-0000-4000-8000-000000000002";
const order = "00000000-0000-4000-8000-000000000003";
const item = "00000000-0000-4000-8000-000000000004";

type Result = { data: unknown; error: { code?: string; message: string } | null };

function client(results: Record<string, Result>) {
  const calls: [string, string, unknown[]][] = [];
  const from = (table: string) => {
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_t, name) {
          if (name === "then") {
            return (resolve: (v: unknown) => unknown) =>
              Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve);
          }
          return (...args: unknown[]) => {
            calls.push([table, String(name), args]);
            return builder;
          };
        },
      },
    );
    return builder;
  };
  const rpc = (name: string, args: unknown) => {
    calls.push([`rpc:${name}`, "args", [args]]);
    return Promise.resolve(results[`rpc:${name}`] ?? { data: null, error: null });
  };
  return { supabase: { from, rpc } as never, calls };
}

const session = (overrides: Partial<Session> = {}): Session => ({
  userId: "00000000-0000-4000-8000-000000000009",
  email: null,
  tenantId: tenant,
  staffRole: "dispatcher",
  aal: "aal2",
  ...overrides,
});

describe("who sees urgent findings", () => {
  it("admins and dispatchers with two-factor login only", () => {
    expect(() => assertOffice(session())).not.toThrow();
    expect(() => assertOffice(session({ staffRole: "admin" }))).not.toThrow();
    expect(() => assertOffice(session({ staffRole: "technician" }))).toThrow(/Not allowed/);
    expect(() => assertOffice(session({ staffRole: null }))).toThrow(/Not allowed/);
    expect(() => assertOffice(session({ aal: "aal1" }))).toThrow(/Two-factor/);
  });
});

describe("open urgent findings", () => {
  const row = {
    id: alert,
    raised_at: "2026-12-15T07:42:00+00:00",
    called_office_at: "2026-12-15T07:43:10.5+00:00",
    work_order: {
      id: order,
      checklist: [{ id: item, text: "Curenje vode" }],
      property: { name: "Kuća Babić", city: "Gradiška" },
    },
    answer: { item_id: item, note: "Pukla cijev", room: { name: "Kupatilo" } },
    raiser: { full_name: "Marko Tehničar" },
  };

  it("not yet taken over, newest first, with what the office needs to act", async () => {
    const { supabase, calls } = client({ field_alert: { data: [row], error: null } });
    expect(await listOpenAlerts(supabase)).toEqual([
      {
        id: alert,
        raisedAt: "2026-12-15T07:42:00.000Z",
        calledOfficeAt: "2026-12-15T07:43:10.500Z",
        workOrderId: order,
        propertyName: "Kuća Babić",
        city: "Gradiška",
        itemLabel: "Curenje vode",
        roomName: "Kupatilo",
        note: "Pukla cijev",
        technicianName: "Marko Tehničar",
      },
    ]);
    const steps = calls.map(([, name, args]) => [name, args]);
    expect(steps).toContainEqual(["is", ["acknowledged_at", null]]);
    expect(steps).toContainEqual(["is", ["deleted_at", null]]);
    expect(steps).toContainEqual(["order", ["raised_at", { ascending: false }]]);
  });

  it("an item no longer on the checklist, no room, no technician name: still listed", async () => {
    const { supabase } = client({
      field_alert: {
        data: [
          {
            ...row,
            called_office_at: null,
            work_order: { ...row.work_order, checklist: null },
            answer: { item_id: item, note: null, room: null },
            raiser: null,
          },
        ],
        error: null,
      },
    });
    expect(await listOpenAlerts(supabase)).toMatchObject([
      { calledOfficeAt: null, itemLabel: null, roomName: null, note: null, technicianName: null },
    ]);
  });

  it("a failed read is an error, never an empty list", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { supabase } = client({
      field_alert: { data: null, error: { code: "XX000", message: "down" } },
    });
    await expect(listOpenAlerts(supabase)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("taken over only through acknowledge_field_alert", async () => {
    const { supabase, calls } = client({
      "rpc:acknowledge_field_alert": { data: "2026-12-15T07:50:00+00:00", error: null },
    });
    await acknowledgeAlert(supabase, alert);
    expect(calls).toEqual([["rpc:acknowledge_field_alert", "args", [{ p_alert_id: alert }]]]);
  });

  it("another tenant's or an unknown alert: not found; a technician: not allowed", async () => {
    const notFound = client({
      "rpc:acknowledge_field_alert": {
        data: null,
        error: { code: "P0002", message: "Alert not found" },
      },
    });
    await expect(acknowledgeAlert(notFound.supabase, alert)).rejects.toMatchObject({
      code: "not_found",
    });
    const forbidden = client({
      "rpc:acknowledge_field_alert": {
        data: null,
        error: { code: "42501", message: "Not allowed" },
      },
    });
    await expect(acknowledgeAlert(forbidden.supabase, alert)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(acknowledgeAlert(forbidden.supabase, "not-a-uuid")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("the office phone", () => {
  it("reads the tenant's numbers; nothing set is null", async () => {
    expect(
      await readTenantPhones(
        client({ "rpc:tenant_phones": { data: { office: "+387 51 123 456" }, error: null } })
          .supabase,
      ),
    ).toEqual({ office: "+387 51 123 456" });
    expect(
      await readTenantPhones(client({ "rpc:tenant_phones": { data: {}, error: null } }).supabase),
    ).toEqual({ office: null });
  });

  it("saved through set_tenant_phone, trimmed; empty clears it", async () => {
    const set = client({ "rpc:set_tenant_phone": { data: {}, error: null } });
    expect(await saveOfficePhone(set.supabase, "  +387 51 123 456 ")).toEqual({ status: "done" });
    expect(await saveOfficePhone(set.supabase, "   ")).toEqual({ status: "done" });
    expect(set.calls).toEqual([
      ["rpc:set_tenant_phone", "args", [{ p_kind: "office", p_phone: "+387 51 123 456" }]],
      ["rpc:set_tenant_phone", "args", [{ p_kind: "office", p_phone: null }]],
    ]);
  });

  it("an invalid number is refused before the database", async () => {
    const set = client({});
    for (const phone of ["abc", "12345", "+387 51 123 456 789 000 1", "051-123-"]) {
      expect(await saveOfficePhone(set.supabase, phone)).toEqual({
        status: "error",
        error: "invalid",
      });
    }
    expect(set.calls).toEqual([]);
  });

  it("the database's refusals: not an admin, not valid, unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: [{ code: string; message: string }, string][] = [
      [{ code: "42501", message: "Only an admin can change tenant settings" }, "notAllowed"],
      [{ code: "22023", message: "The phone number is not valid" }, "invalid"],
      [{ code: "XX000", message: "down" }, "unavailable"],
    ];
    for (const [error, expected] of cases) {
      const { supabase } = client({ "rpc:set_tenant_phone": { data: null, error } });
      expect(await saveOfficePhone(supabase, "051 123 456")).toEqual({
        status: "error",
        error: expected,
      });
    }
  });
});

// The map module (migration 0036): the office location, where the suggested visit order starts.
describe("the office location", () => {
  it("reads it; nothing set, or a value that does not pass the rule, is null", async () => {
    expect(
      await readOfficeLocation(
        client({
          "rpc:office_location": { data: { latitude: 45.1449, longitude: 17.2545 }, error: null },
        }).supabase,
      ),
    ).toEqual({ latitude: 45.1449, longitude: 17.2545 });
    for (const data of [null, { latitude: 91, longitude: 0 }, "x"]) {
      expect(
        await readOfficeLocation(client({ "rpc:office_location": { data, error: null } }).supabase),
      ).toBeNull();
    }
  });

  it("a failed read is an error, not a missing location", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      readOfficeLocation(
        client({ "rpc:office_location": { data: null, error: { code: "XX000", message: "x" } } })
          .supabase,
      ),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("saved through set_office_location from 'lat, lng' as copied from a map; empty clears it", async () => {
    const set = client({ "rpc:set_office_location": { data: {}, error: null } });
    expect(await saveOfficeLocation(set.supabase, " 45.14491234, 17.2545 ")).toEqual({
      status: "done",
    });
    expect(await saveOfficeLocation(set.supabase, "45.1449 17.2545")).toEqual({ status: "done" });
    expect(await saveOfficeLocation(set.supabase, "  ")).toEqual({ status: "done" });
    expect(set.calls).toEqual([
      ["rpc:set_office_location", "args", [{ p_latitude: 45.144912, p_longitude: 17.2545 }]],
      ["rpc:set_office_location", "args", [{ p_latitude: 45.1449, p_longitude: 17.2545 }]],
      ["rpc:set_office_location", "args", [{ p_latitude: null, p_longitude: null }]],
    ]);
  });

  it("an invalid location is refused before the database", async () => {
    const set = client({});
    for (const raw of ["45.1449", "abc, def", "91, 17", "45, 181", "45,1, 17,2"]) {
      expect(await saveOfficeLocation(set.supabase, raw)).toEqual({
        status: "error",
        error: "invalid",
      });
    }
    expect(set.calls).toEqual([]);
  });

  it("the database's refusals: not an admin, not valid, unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: [{ code: string; message: string }, string][] = [
      [{ code: "42501", message: "Only an admin can change tenant settings" }, "notAllowed"],
      [{ code: "22023", message: "The location is not valid" }, "invalid"],
      [{ code: "XX000", message: "down" }, "unavailable"],
    ];
    for (const [error, expected] of cases) {
      const { supabase } = client({ "rpc:set_office_location": { data: null, error } });
      expect(await saveOfficeLocation(supabase, "45.1449, 17.2545")).toEqual({
        status: "error",
        error: expected,
      });
    }
  });
});
