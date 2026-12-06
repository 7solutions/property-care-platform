import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("favicon", () => {
  it("is the logo mark from the design system", () => {
    const mark = readFileSync(
      resolve(import.meta.dirname, "../../../docs/design-system/logos/pazikuca-mark.svg"),
      "utf8",
    );
    expect(readFileSync(resolve(import.meta.dirname, "icon.svg"), "utf8")).toBe(mark);
  });
});
