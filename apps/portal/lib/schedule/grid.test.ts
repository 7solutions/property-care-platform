import { describe, expect, it } from "vitest";
import { buildSchedule, type ScheduleOrder } from "./grid";

const tz = "Europe/Sarajevo";
const days = [
  "2026-12-07",
  "2026-12-08",
  "2026-12-09",
  "2026-12-10",
  "2026-12-11",
  "2026-12-12",
  "2026-12-13",
];
const ana = { id: "t-ana", full_name: "Ana Kovač" };
const marko = { id: "t-marko", full_name: "Marko Babić" };

const order = (values: Partial<ScheduleOrder>): ScheduleOrder => ({
  id: "o",
  type: "visit",
  status: "scheduled",
  window_from: null,
  window_to: null,
  technician_id: null,
  technician: null,
  visit_month: null,
  visit_number: null,
  property: { id: "p", name: "Kuća Jovanović", area: { name: "Gradiška" } },
  contract: null,
  ...values,
});

describe("buildSchedule: the week view per technician (AP-41)", () => {
  const orders = [
    order({
      id: "a2",
      technician_id: ana.id,
      window_from: "2026-12-08T09:00:00Z",
      window_to: "2026-12-08T10:00:00Z",
    }),
    order({
      id: "a1",
      technician_id: ana.id,
      window_from: "2026-12-08T07:30:00Z",
      window_to: "2026-12-08T08:30:00Z",
      property: { id: "p2", name: "Stan Babić", area: { name: "Laktaši" } },
    }),
    order({
      id: "m1",
      technician_id: marko.id,
      window_from: "2026-12-13T07:00:00Z",
      window_to: "2026-12-13T08:00:00Z",
      type: "intervention",
    }),
    // Late on Sunday in UTC is already Monday of the next week in Sarajevo: not in this week.
    order({
      id: "next",
      technician_id: marko.id,
      window_from: "2026-12-13T23:30:00Z",
      window_to: "2026-12-14T00:30:00Z",
    }),
    order({
      id: "gone",
      technician_id: ana.id,
      status: "cancelled",
      window_from: "2026-12-09T07:00:00Z",
      window_to: "2026-12-09T08:00:00Z",
    }),
    order({
      id: "u1",
      status: "draft",
      visit_month: "2027-01-01",
      visit_number: 2,
      contract: { package_name: "Comfort" },
    }),
    order({
      id: "u0",
      status: "draft",
      visit_month: "2026-12-01",
      visit_number: 1,
      contract: { package_name: "Basic" },
      technician_id: ana.id,
    }),
    order({
      id: "u2",
      status: "draft",
      type: "intervention",
      property: { id: "p3", name: "Apartman Laktaši", area: null },
    }),
  ];
  const schedule = buildSchedule({ orders, technicians: [marko, ana], days, timeZone: tz });

  it("one row per technician, by name, with the areas and number of orders of the week", () => {
    expect(schedule.rows.map((row) => [row.technician.full_name, row.areas, row.count])).toEqual([
      ["Ana Kovač", ["Gradiška", "Laktaši"], 2],
      ["Marko Babić", ["Gradiška"], 1],
    ]);
  });

  it("cards sit on their local day, sorted by time, with the local start time", () => {
    const ana = schedule.rows[0]!;
    expect(ana.cells["2026-12-08"]!.map((card) => [card.id, card.time])).toEqual([
      ["a1", "08:30"],
      ["a2", "10:00"],
    ]);
    expect(ana.cells["2026-12-09"]).toEqual([]);
    expect(schedule.rows[1]!.cells["2026-12-13"]!.map((card) => card.id)).toEqual(["m1"]);
  });

  it("drafts are unassigned: oldest visit month first, then orders without one", () => {
    expect(schedule.unassigned.map((card) => card.id)).toEqual(["u0", "u1", "u2"]);
    expect(schedule.unassigned[0]).toMatchObject({ packageName: "Basic", visitNumber: 1 });
  });

  it("counts the week's orders", () => {
    expect(schedule.weekCount).toBe(3);
  });

  it("an order of a technician who is no longer listed still gets a row", () => {
    const other = buildSchedule({
      orders: [
        order({
          id: "x",
          technician_id: "t-old",
          technician: { full_name: "Bivši Tehničar" },
          window_from: "2026-12-07T07:00:00Z",
          window_to: "2026-12-07T08:00:00Z",
        }),
      ],
      technicians: [ana],
      days,
      timeZone: tz,
    });
    expect(other.rows.map((row) => row.technician.full_name)).toEqual([
      "Ana Kovač",
      "Bivši Tehničar",
    ]);
  });
});
