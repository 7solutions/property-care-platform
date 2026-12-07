import { describe, expect, it } from "vitest";
import { format } from "./i18n";

describe("format", () => {
  it("fills placeholders", () => {
    expect(format("Prijavljeni ste kao {email}", { email: "a@b.ba" })).toBe(
      "Prijavljeni ste kao a@b.ba",
    );
  });

  it("leaves unknown placeholders visible", () => {
    expect(format("{missing}", {})).toBe("{missing}");
  });
});
