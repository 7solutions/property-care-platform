import { describe, expect, it } from "vitest";
import { mapLink, parsePropertyListQuery, propertyListHref } from "./query";

describe("parsePropertyListQuery", () => {
  it("reads search, status and page from the URL", () => {
    expect(parsePropertyListQuery({ q: "  Kuća  ", status: "inactive", page: "3" })).toEqual({
      q: "Kuća",
      status: "inactive",
      page: 3,
    });
  });

  it("ignores unknown statuses, bad pages and repeated parameters", () => {
    expect(parsePropertyListQuery({ status: "deleted", page: "0" })).toEqual({
      q: "",
      status: null,
      page: 1,
    });
    expect(parsePropertyListQuery({ q: ["a", "b"], page: "-2" })).toEqual({
      q: "a",
      status: null,
      page: 1,
    });
  });

  it("limits the search text", () => {
    expect(parsePropertyListQuery({ q: "x".repeat(500) }).q).toHaveLength(100);
  });
});

describe("propertyListHref", () => {
  const query = { q: "Gradiška", status: "active" as const, page: 2 };

  it("keeps the filters and drops page 1", () => {
    expect(propertyListHref(query)).toBe("/properties?q=Gradi%C5%A1ka&status=active&page=2");
    expect(propertyListHref(query, { page: 1 })).toBe("/properties?q=Gradi%C5%A1ka&status=active");
    expect(propertyListHref({ q: "", status: null, page: 1 })).toBe("/properties");
  });
});

describe("mapLink", () => {
  it("links to the coordinates on a map", () => {
    expect(mapLink("45.145612", "17.255101")).toBe(
      "https://www.google.com/maps/search/?api=1&query=45.145612%2C17.255101",
    );
  });

  it("has no link without coordinates", () => {
    expect(mapLink(null, null)).toBeNull();
  });
});
