import { colors } from "@pcp/shared/design-tokens";
import { describe, expect, it } from "vitest";
import { themes } from "./theme";

describe("mobile theme", () => {
  it("uses the token colours for each theme", () => {
    expect(themes.light.colors).toBe(colors.light);
    expect(themes.dark.colors.surface).toBe(colors.dark.surface);
  });

  it("builds text styles from type tokens", () => {
    expect(themes.light.text.body).toEqual({
      fontFamily: "Inter_400Regular",
      fontSize: 15,
      lineHeight: 22,
    });
    expect(themes.light.text.label.fontFamily).toBe("Inter_600SemiBold");
    expect(themes.light.text.display.fontFamily).toBe("Inter_800ExtraBold");
    // -0.02em at 52 px
    expect(themes.light.text.display.letterSpacing).toBeCloseTo(-1.04);
  });

  it("exposes spacing, radius and size in points", () => {
    expect(themes.light.space[5]).toBe(20);
    expect(themes.light.radius.lg).toBe(14);
    expect(themes.light.size.buttonHeight).toBe(52);
  });
});
