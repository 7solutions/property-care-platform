import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateDesignTokens, outputDir, parseTokens, readTokensJson } from "./generate";
import { colors, radius, space, typography } from "./index";

describe("design tokens", () => {
  it("generated files match docs/design-system/tokens.json (run pnpm tokens:generate)", async () => {
    const files = await generateDesignTokens(await readTokensJson());
    for (const [name, expected] of Object.entries(files)) {
      const actual = await readFile(resolve(outputDir, name), "utf8");
      expect(actual.replace(/\r\n/g, "\n"), name).toBe(expected);
    }
  });

  it("defines every colour in both themes", () => {
    expect(Object.keys(colors.dark)).toEqual(Object.keys(colors.light));
    expect(colors.light.brand).toBe("#1F5C4A");
    expect(colors.dark.surfaceRaised).toBe("#1C211F");
  });

  it("exports spacing, radius and type as numbers", () => {
    expect(space[4]).toBe(16);
    expect(radius.lg).toBe(14);
    expect(typography.display).toEqual({
      fontSize: 52,
      lineHeight: 56,
      fontWeight: 800,
      letterSpacingEm: -0.02,
    });
  });

  it("rejects invalid token values", async () => {
    const raw = (await readTokensJson()) as { color: { tokens: { value: { light: string } }[] } };
    const broken = structuredClone(raw);
    broken.color.tokens[0]!.value.light = "green";
    expect(() => parseTokens(broken)).toThrow(/colour/);
  });
});
