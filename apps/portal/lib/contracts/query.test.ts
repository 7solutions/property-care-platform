import { describe, expect, it } from "vitest";
import { contractListHref, parseContractListQuery } from "./query";

const pkg = "00000000-0000-4000-8000-000000000111";

describe("parseContractListQuery", () => {
  it("reads search, effective status, package and page", () => {
    expect(
      parseContractListQuery({ q: " Babić ", status: "ended", package: pkg, page: "2" }),
    ).toEqual({ q: "Babić", status: "ended", packageId: pkg, page: 2 });
  });

  it("ignores unknown values", () => {
    expect(parseContractListQuery({ status: "paused", package: "basic", page: "x" })).toEqual({
      q: "",
      status: null,
      packageId: null,
      page: 1,
    });
  });
});

describe("contractListHref", () => {
  it("keeps the filters and drops page 1", () => {
    const query = { q: "Kuća", status: "active" as const, packageId: pkg, page: 3 };
    expect(contractListHref(query)).toBe(
      `/contracts?q=Ku%C4%87a&status=active&package=${pkg}&page=3`,
    );
    expect(contractListHref(query, { page: 1, status: null })).toBe(
      `/contracts?q=Ku%C4%87a&package=${pkg}`,
    );
    expect(contractListHref({ q: "", status: null, packageId: null, page: 1 })).toBe("/contracts");
  });
});
