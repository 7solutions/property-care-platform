import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "./redirect";

describe("safeRedirectPath", () => {
  it("keeps local paths", () => {
    expect(safeRedirectPath("/customers?page=2")).toBe("/customers?page=2");
  });

  it("falls back to the dashboard for anything else", () => {
    for (const value of [
      null,
      undefined,
      "",
      "https://evil.test",
      "//evil.test",
      String.raw`/\evil.test`,
      "customers",
      "/login",
    ]) {
      expect(safeRedirectPath(value)).toBe("/");
    }
  });
});
