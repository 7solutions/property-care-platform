import type { FieldOrderDetail } from "@pcp/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const { getSync, syncChangedLimit } = await import("./sync");
const { ReportError } = await import("@/lib/reports/errors");

// GET /api/v1/sync (field app PR 3a): every assigned order's version, the details of those
// changed since the app's cursor, and which held orders were cancelled. Access details are
// never part of it (the detail is the one of GET /work-orders/{id}).

const me = "00000000-0000-4000-8000-000000000002";
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-12-15T10:00:00.000Z");

type Row = { id: string; updated_at: string };

/** The caller's client: the assigned orders query and the cancelled-orders function. */
function userClient(rowsOf: Row[], cancelled: string[] = [], failing = false) {
  const steps: [string, unknown[]][] = [];
  const rpc = vi.fn(async () => ({ data: cancelled, error: null }));
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_target, name) {
        if (name === "then") {
          return (resolve: (value: unknown) => unknown) =>
            Promise.resolve(
              failing
                ? { data: null, error: { code: "XX000", message: "down" } }
                : { data: rowsOf, error: null },
            ).then(resolve);
        }
        return (...args: unknown[]) => {
          steps.push([String(name), args]);
          return builder;
        };
      },
    },
  );
  const client = { from: (table: string) => (steps.push(["from", [table]]), builder), rpc };
  return { client: client as never, steps, rpc };
}

const detail = (id: string, updatedAt: string): FieldOrderDetail => ({
  id,
  type: "visit",
  status: "scheduled",
  priority: "normal",
  windowFrom: null,
  windowTo: null,
  updatedAt,
  description: null,
  property: {
    id: idOf(900),
    name: "Kuća",
    street: "Vidovdanska 1",
    city: "Gradiška",
    postalCode: null,
    latitude: null,
    longitude: null,
    type: "house",
    features: [],
    notes: null,
  },
  rooms: [],
  checklist: [],
  meters: [],
  hasAccessDetails: false,
});

const rowsAt = (...times: string[]) =>
  times.map((time, i) => ({ id: idOf(i + 1), updated_at: time }));

/** Details from the rows, as GET /work-orders/{id} would give them. */
const detailsFrom = (rows: Row[]) =>
  vi.fn(async (_supabase: unknown, id: string) => {
    const row = rows.find((r) => r.id === id)!;
    return detail(id, new Date(row.updated_at).toISOString());
  });

describe("GET /api/v1/sync", () => {
  it("first sync: every assigned order is changed; the cursor is a minute before now", async () => {
    const rows = rowsAt("2026-12-14T08:00:00+00:00", "2026-12-15T09:00:00+00:00");
    const { client, steps, rpc } = userClient(rows);
    const result = await getSync(
      client,
      me,
      { since: null, held: [] },
      { now, detail: detailsFrom(rows) },
    );
    expect(result.cursor).toBe("2026-12-15T09:59:00.000Z");
    expect(result.assigned).toEqual([
      { id: idOf(1), updatedAt: "2026-12-14T08:00:00.000Z" },
      { id: idOf(2), updatedAt: "2026-12-15T09:00:00.000Z" },
    ]);
    expect(result.changed.map((o) => o.id)).toEqual([idOf(1), idOf(2)]);
    expect(result.more).toBe(false);
    expect(result.cancelled).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    // Only the caller's own open orders, oldest change first.
    expect(steps).toEqual([
      ["from", ["work_order"]],
      ["select", ["id, updated_at"]],
      ["eq", ["technician_id", me]],
      ["is", ["deleted_at", null]],
      ["in", ["status", ["scheduled", "in_progress", "completed"]]],
      ["order", ["updated_at", { ascending: true }]],
      ["order", ["id", { ascending: true }]],
      ["limit", [500]],
    ]);
  });

  it("since the cursor: only orders changed after it", async () => {
    const rows = rowsAt(
      "2026-12-15T08:00:00+00:00",
      "2026-12-15T09:00:00+00:00",
      "2026-12-15T09:30:00+00:00",
    );
    const { client } = userClient(rows);
    const result = await getSync(
      client,
      me,
      { since: "2026-12-15T09:00:00.000Z", held: [] },
      { now, detail: detailsFrom(rows) },
    );
    expect(result.assigned).toHaveLength(3);
    expect(result.changed.map((o) => o.id)).toEqual([idOf(3)]);
  });

  it("many changes come in pages; orders changed at the same instant stay on one page", async () => {
    const times = Array.from({ length: syncChangedLimit + 5 }, (_, i) =>
      i < syncChangedLimit - 1
        ? `2026-12-15T08:${String(i).padStart(2, "0")}:00+00:00`
        : "2026-12-15T09:00:00+00:00",
    );
    const rows = rowsAt(...times);
    const { client } = userClient(rows);
    const first = await getSync(
      client,
      me,
      { since: null, held: [] },
      { now, detail: detailsFrom(rows) },
    );
    // 19 earlier ones, then all 6 of 09:00 together (the monthly job saves many at once).
    expect(first.changed).toHaveLength(syncChangedLimit + 5);
    expect(first.more).toBe(false);

    const later = [...rows, { id: idOf(99), updated_at: "2026-12-15T09:30:00+00:00" }];
    const paged = await getSync(
      userClient(later).client,
      me,
      { since: null, held: [] },
      {
        now,
        detail: detailsFrom(later),
      },
    );
    expect(paged.changed).toHaveLength(syncChangedLimit + 5);
    expect(paged.more).toBe(true);
    expect(paged.cursor).toBe("2026-12-15T09:00:00.000Z");
    const rest = await getSync(
      userClient(later).client,
      me,
      { since: paged.cursor, held: [] },
      {
        now,
        detail: detailsFrom(later),
      },
    );
    expect(rest.changed.map((o) => o.id)).toEqual([idOf(99)]);
    expect(rest.more).toBe(false);
  });

  it("names the held orders that were cancelled (the database decides which)", async () => {
    const held = [idOf(7), idOf(8)];
    const { client, rpc } = userClient([], [idOf(8)]);
    const result = await getSync(
      client,
      me,
      { since: null, held },
      { now, detail: detailsFrom([]) },
    );
    expect(rpc).toHaveBeenCalledWith("field_cancelled_orders", { p_ids: held });
    expect(result.cancelled).toEqual([idOf(8)]);
  });

  it("an order gone between the list and its detail is left out", async () => {
    const rows = rowsAt("2026-12-15T08:00:00+00:00", "2026-12-15T09:00:00+00:00");
    const { client } = userClient(rows);
    const detailOf = vi.fn(async (_supabase: unknown, id: string) => {
      if (id === idOf(1)) throw new ReportError("not_found", "Work order not found");
      return detail(id, "2026-12-15T09:00:00.000Z");
    });
    const result = await getSync(client, me, { since: null, held: [] }, { now, detail: detailOf });
    expect(result.changed.map((o) => o.id)).toEqual([idOf(2)]);
  });

  it("a failing database is 500, never a partial answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = userClient([], [], true);
    await expect(
      getSync(client, me, { since: null, held: [] }, { now, detail: detailsFrom([]) }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });
});
