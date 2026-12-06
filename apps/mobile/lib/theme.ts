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

/** React Native text styles from the type tokens; letter spacing converted from em to points. */
function buildTextStyles(): TextStyles {
  const styles = {} as TextStyles;
  for (const name of Object.keys(typography) as TypographyToken[]) {
    const { fontSize, lineHeight, fontWeight, letterSpacingEm } = typography[name];
    styles[name] = {
      fontSize,
      lineHeight,
      fontWeight,
      ...(letterSpacingEm ? { letterSpacing: letterSpacingEm * fontSize } : {}),
    };
  }
  return styles;
}

const text = buildTextStyles();

/**
 * Theme for the mobile apps, built only from design tokens (CLAUDE.md, rule 11).
 * Inter is not loaded yet, so text uses the system font until it is added.
 */
export function createTheme(name: ThemeName) {
  return { name, colors: colors[name], space, radius, size, text } as const;
}

export const themes = {
  light: createTheme("light"),
  dark: createTheme("dark"),
} as const;

export type Theme = (typeof themes)[ThemeName];
