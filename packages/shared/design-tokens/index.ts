// Generated from docs/design-system/tokens.json by `pnpm tokens:generate`. Do not edit.
// Numbers are pixels (density-independent points in React Native).

export const themeNames = ["light", "dark"] as const;
export type ThemeName = (typeof themeNames)[number];

export const colors = {
  light: {
    surface: "#F6F5F1",
    surfaceRaised: "#FFFFFF",
    surfaceSunken: "#F1EFEA",
    line: "#E4E1D8",
    lineStrong: "#858C88",
    ink: "#1B1F1D",
    inkSecondary: "#3F4743",
    inkMuted: "#5B635F",
    onInk: "#FFFFFF",
    brand: "#1F5C4A",
    brandHover: "#15453A",
    brandSoft: "#E3EEE9",
    brandTint: "#D4E6DF",
    onBrand: "#FFFFFF",
    success: "#2E7D5B",
    warning: "#8A5300",
    warningSoft: "#FFF4E0",
    warningLine: "#F0D29A",
    danger: "#B42318",
    dangerSoft: "#FDE7E5",
    dangerInk: "#8A1C12",
    onDanger: "#FFFFFF",
    info: "#2B4E86",
    infoSoft: "#E8EEF7",
    whatsapp: "#1A7A4E",
    focusRing: "#1F5C4A",
  },
  dark: {
    surface: "#121614",
    surfaceRaised: "#1C211F",
    surfaceSunken: "#252B28",
    line: "#333A36",
    lineStrong: "#6E7671",
    ink: "#F1F2EE",
    inkSecondary: "#C9CFCB",
    inkMuted: "#A3ABA6",
    onInk: "#121614",
    brand: "#5DB592",
    brandHover: "#77C6A6",
    brandSoft: "#1C3A2F",
    brandTint: "#2B5446",
    onBrand: "#0B1A14",
    success: "#6CCB9C",
    warning: "#F2BB66",
    warningSoft: "#3A2B12",
    warningLine: "#6E5222",
    danger: "#FF8A80",
    dangerSoft: "#3D1A17",
    dangerInk: "#FFB4AC",
    onDanger: "#2A0D0A",
    info: "#9BBBF0",
    infoSoft: "#1C2940",
    whatsapp: "#2FA36D",
    focusRing: "#5DB592",
  },
} as const;

export type ColorToken = keyof (typeof colors)["light"];
export type ThemeColors = Record<ColorToken, string>;

export const space = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  12: 48,
  20: 80,
} as const;

export type SpaceToken = keyof typeof space;

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999,
} as const;

export const size = {
  touchTarget: 44,
  buttonHeight: 52,
  photoThumb: 72,
  controlHeight: 42,
  navWidth: 240,
  scheduleLabelWidth: 150,
  scheduleDayMin: 112,
  scheduleAsideWidth: 260,
} as const;

export const fontFamily = {
  sans: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
} as const;

export const typography = {
  display: { fontSize: 52, lineHeight: 56, fontWeight: 800, letterSpacingEm: -0.02 },
  headingXl: { fontSize: 36, lineHeight: 42, fontWeight: 800, letterSpacingEm: -0.01 },
  headingLg: { fontSize: 26, lineHeight: 32, fontWeight: 700, letterSpacingEm: 0 },
  headingMd: { fontSize: 20, lineHeight: 26, fontWeight: 700, letterSpacingEm: 0 },
  headingSm: { fontSize: 17, lineHeight: 24, fontWeight: 700, letterSpacingEm: 0 },
  bodyLg: { fontSize: 17, lineHeight: 26, fontWeight: 400, letterSpacingEm: 0 },
  body: { fontSize: 15, lineHeight: 22, fontWeight: 400, letterSpacingEm: 0 },
  bodySm: { fontSize: 14, lineHeight: 20, fontWeight: 400, letterSpacingEm: 0 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: 600, letterSpacingEm: 0 },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: 400, letterSpacingEm: 0 },
  metric: { fontSize: 30, lineHeight: 36, fontWeight: 700, letterSpacingEm: 0 },
  reading: { fontSize: 22, lineHeight: 28, fontWeight: 700, letterSpacingEm: 0 },
} as const;

export type TypographyToken = keyof typeof typography;

/** Tailwind theme names (bg-<color>, text-<text>, p-<spacing>, rounded-<radius>), e.g. for class merging. */
export const tailwindNames = {
  color: [
    "surface",
    "surface-raised",
    "surface-sunken",
    "line",
    "line-strong",
    "ink",
    "ink-secondary",
    "ink-muted",
    "on-ink",
    "brand",
    "brand-hover",
    "brand-soft",
    "brand-tint",
    "on-brand",
    "success",
    "warning",
    "warning-soft",
    "warning-line",
    "danger",
    "danger-soft",
    "danger-ink",
    "on-danger",
    "info",
    "info-soft",
    "whatsapp",
    "focus-ring",
  ],
  text: [
    "display",
    "heading-xl",
    "heading-lg",
    "heading-md",
    "heading-sm",
    "body-lg",
    "body",
    "body-sm",
    "label",
    "caption",
    "metric",
    "reading",
  ],
  spacing: [
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "8",
    "12",
    "20",
    "touch-target",
    "button-height",
    "photo-thumb",
    "control-height",
    "nav-width",
    "schedule-label-width",
    "schedule-day-min",
    "schedule-aside-width",
  ],
  radius: ["sm", "md", "lg", "xl", "pill"],
} as const;
