import { describe, expect, it } from "vitest";
import { parseWorkOrderListQuery, workOrderListHref } from "./query";

const tech = "00000000-0000-4000-8000-000000000013";

describe("parseWorkOrderListQuery", () => {
  it("reads search, status, type, technician and page", () => {
    expect(
      parseWorkOrderListQuery({
        q: " kuća ",
        status: "scheduled",
        type: "visit",
        technician: tech,
        page: "3",
      }),
    ).toEqual({ q: "kuća", status: "scheduled", type: "visit", technicianId: tech, page: 3 });
  });

  it("ignores unknown values", () => {
    expect(
      parseWorkOrderListQuery({ status: "done", type: "party", technician: "ana", page: "0" }),
    ).toEqual({
      q: "",
      status: null,
      type: null,
      technicianId: null,
      page: 1,
    });
  });
});

describe("workOrderListHref", () => {
  it("keeps the filters and drops page 1", () => {
    const query = { q: "", status: "draft" as const, type: null, technicianId: tech, page: 1 };
    expect(workOrderListHref(query)).toBe(`/work-orders?status=draft&technician=${tech}`);
    expect(workOrderListHref(query, { page: 2, status: null })).toBe(
      `/work-orders?technician=${tech}&page=2`,
    );
  });
});
