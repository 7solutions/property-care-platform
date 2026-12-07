import { describe, expect, it } from "vitest";
import { hasSingleAdmin } from "./admins";

describe("hasSingleAdmin (decided 2026-12-07: every tenant keeps at least two admins)", () => {
  it("warns when exactly one active admin is left", () => {
    expect(
      hasSingleAdmin([{ role: "admin" }, { role: "dispatcher" }, { role: "technician" }]),
    ).toBe(true);
  });

  it("does not warn with two or more admins", () => {
    expect(hasSingleAdmin([{ role: "admin" }, { role: "admin" }])).toBe(false);
    expect(hasSingleAdmin([{ role: "admin" }, { role: "admin" }, { role: "admin" }])).toBe(false);
  });

  it("does not count removed staff", () => {
    expect(
      hasSingleAdmin([{ role: "admin" }, { role: "admin", deleted_at: "2026-12-01T10:00:00Z" }]),
    ).toBe(true);
  });

  it("has nothing to warn about without any admin row (the database keeps one)", () => {
    expect(hasSingleAdmin([])).toBe(false);
  });
});
