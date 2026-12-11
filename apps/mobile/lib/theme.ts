import {
  colors,
  radius,
  size,
  space,
  typography,
  type ThemeName,
  type TypographyToken,
} from "@pcp/shared/design-tokens";
import type { TextStyle } from "react-native";

type TextStyles = Record<TypographyToken, TextStyle>;

/**
 * Inter, one font file per weight (loaded in src/app/_layout.tsx under these names). On
 * Android a custom font does not switch files by fontWeight, so each style names its file.
 */
export const interFonts = {
  400: "Inter_400Regular",
  600: "Inter_600SemiBold",
  700: "Inter_700Bold",
  800: "Inter_800ExtraBold",
} as const;

function interFor(weight: number): string {
  if (weight >= 800) return interFonts[800];
  if (weight >= 700) return interFonts[700];
  if (weight >= 600) return interFonts[600];
  return interFonts[400];
}

/** React Native text styles from the type tokens; letter spacing converted from em to points. */
function buildTextStyles(): TextStyles {
  const styles = {} as TextStyles;
  for (const name of Object.keys(typography) as TypographyToken[]) {
    const { fontSize, lineHeight, fontWeight, letterSpacingEm } = typography[name];
    styles[name] = {
      fontFamily: interFor(fontWeight),
      fontSize,
      lineHeight,
      ...(letterSpacingEm ? { letterSpacing: letterSpacingEm * fontSize } : {}),
    };
  }
  return styles;
}

const text = buildTextStyles();

/**
 * Theme for the mobile apps, built only from design tokens (CLAUDE.md, rule 11).
 */
export function createTheme(name: ThemeName) {
  return { name, colors: colors[name], space, radius, size, text } as const;
}

export const themes = {
  light: createTheme("light"),
  dark: createTheme("dark"),
} as const;

export type Theme = (typeof themes)[ThemeName];
