import { describe, expect, it } from "vitest";
import {
  customerListHref,
  foldDiacritics,
  likePattern,
  pageRange,
  pageSize,
  parseCustomerListQuery,
} from "./query";

describe("parseCustomerListQuery", () => {
  it("defaults to all customers, first page", () => {
    expect(parseCustomerListQuery({})).toEqual({ q: "", status: null, page: 1 });
  });

  it("reads search, status and page", () => {
    expect(parseCustomerListQuery({ q: "  Jovanović ", status: "active", page: "3" })).toEqual({
      q: "Jovanović",
      status: "active",
      page: 3,
    });
  });

  it("ignores unknown statuses, bad pages and repeated parameters", () => {
    expect(parseCustomerListQuery({ status: "deleted", page: "-2" })).toEqual({
      q: "",
      status: null,
      page: 1,
    });
    expect(parseCustomerListQuery({ q: ["a", "b"], page: "abc" })).toEqual({
      q: "a",
      status: null,
      page: 1,
    });
    expect(parseCustomerListQuery({ page: "1.5" }).page).toBe(1);
  });

  it("limits the search text", () => {
    expect(parseCustomerListQuery({ q: "x".repeat(500) }).q).toHaveLength(100);
  });
});

describe("likePattern", () => {
  it("matches anywhere in the text", () => {
    expect(likePattern("milan")).toBe("%milan%");
  });

  it("treats wildcards typed by the user as plain characters", () => {
    expect(likePattern("50%_off")).toBe("%50\\%\\_off%");
    expect(likePattern("a\\b")).toBe("%a\\\\b%");
  });

  it("drops the PostgREST wildcard", () => {
    expect(likePattern("mi*an")).toBe("%mian%");
  });
});

describe("pageRange", () => {
  it("returns the inclusive row range of a page", () => {
    expect(pageRange(1)).toEqual([0, pageSize - 1]);
    expect(pageRange(3)).toEqual([2 * pageSize, 3 * pageSize - 1]);
  });
});

describe("customerListHref", () => {
  it("keeps only the parameters that are set", () => {
    expect(customerListHref({ q: "", status: null, page: 1 })).toBe("/customers");
    expect(customerListHref({ q: "Ana Marić", status: "lead", page: 2 })).toBe(
      "/customers?q=Ana+Mari%C4%87&status=lead&page=2",
    );
  });

  it("applies overrides, e.g. for the next page", () => {
    expect(customerListHref({ q: "x", status: null, page: 1 }, { page: 2 })).toBe(
      "/customers?q=x&page=2",
    );
  });
});

describe("foldDiacritics", () => {
  it("maps Bosnian letters like the database's search text", () => {
    expect(foldDiacritics("Đurić Čolić Šećerović Žabić")).toBe("Duric Colic Secerovic Zabic");
    expect(foldDiacritics("đčćšž")).toBe("dccsz");
  });

  it("leaves other text alone", () => {
    expect(foldDiacritics("Müller +49 170")).toBe("Müller +49 170");
  });
});
