import type { TypographyToken } from "@pcp/shared/design-tokens";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text as RNText,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from "react-native";
import type { Theme } from "../../lib/theme";
import { useTheme } from "../../lib/use-theme";

// Small building blocks for the field app, styled only with design tokens (CLAUDE.md rule 11;
// docs/design-system/README.md). Touch targets are at least size.touchTarget.

type ColorName = keyof Theme["colors"];

export function Text({
  variant = "body",
  color = "ink",
  style,
  ...props
}: TextProps & { variant?: TypographyToken; color?: ColorName }) {
  const theme = useTheme();
  return <RNText {...props} style={[theme.text[variant], { color: theme.colors[color] }, style]} />;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: theme.colors.surfaceRaised,
          borderColor: theme.colors.line,
          borderWidth: 1,
          borderRadius: theme.radius.lg,
          padding: theme.space[4],
          gap: theme.space[2],
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space[2] }}>
      <Text variant="label" color="inkMuted" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

type ButtonVariant = "primary" | "secondary" | "danger";

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  busy?: boolean;
}) {
  const theme = useTheme();
  const colors = {
    primary: { bg: theme.colors.brand, fg: theme.colors.onBrand, border: theme.colors.brand },
    secondary: {
      bg: theme.colors.surfaceRaised,
      fg: theme.colors.ink,
      border: theme.colors.lineStrong,
    },
    danger: { bg: theme.colors.danger, fg: theme.colors.onDanger, border: theme.colors.danger },
  }[variant];
  const inactive = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.size.buttonHeight,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bg,
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        gap: theme.space[2],
        paddingHorizontal: theme.space[4],
        opacity: inactive ? 0.6 : pressed ? 0.85 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={colors.fg} /> : null}
      <RNText style={[theme.text.headingSm, { color: colors.fg }]}>{label}</RNText>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space[1] }}>
      <Text variant="label" color="inkSecondary">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.colors.inkMuted}
        {...props}
        style={[
          theme.text.bodyLg,
          {
            minHeight: theme.size.buttonHeight,
            borderWidth: 1,
            borderColor: theme.colors.lineStrong,
            borderRadius: theme.radius.md,
            paddingHorizontal: theme.space[3],
            backgroundColor: theme.colors.surfaceRaised,
            color: theme.colors.ink,
          },
        ]}
      />
    </View>
  );
}

type Tone = "info" | "warning" | "danger";

export function Banner({ tone, children }: { tone: Tone; children: ReactNode }) {
  const theme = useTheme();
  const style = {
    info: { bg: theme.colors.infoSoft, border: theme.colors.info, fg: "info" as const },
    warning: {
      bg: theme.colors.warningSoft,
      border: theme.colors.warningLine,
      fg: "warning" as const,
    },
    danger: { bg: theme.colors.dangerSoft, border: theme.colors.danger, fg: "dangerInk" as const },
  }[tone];
  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: style.bg,
        borderColor: style.border,
        borderWidth: 1,
        borderRadius: theme.radius.md,
        padding: theme.space[3],
      }}
    >
      <Text variant="bodySm" color={style.fg}>
        {children}
      </Text>
    </View>
  );
}

export function Badge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "neutral" | "brand" | "warning" | "danger";
}) {
  const theme = useTheme();
  const style = {
    neutral: { bg: theme.colors.surfaceSunken, fg: "inkSecondary" as const },
    brand: { bg: theme.colors.brandSoft, fg: "brand" as const },
    warning: { bg: theme.colors.warningSoft, fg: "warning" as const },
    danger: { bg: theme.colors.dangerSoft, fg: "dangerInk" as const },
  }[tone];
  return (
    <View
      style={{
        backgroundColor: style.bg,
        borderRadius: theme.radius.pill,
        paddingHorizontal: theme.space[2],
        paddingVertical: theme.space[1],
        alignSelf: "flex-start",
      }}
    >
      <Text variant="caption" color={style.fg}>
        {label}
      </Text>
    </View>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: theme.space[6],
        gap: theme.space[4],
        backgroundColor: theme.colors.surface,
      }}
    >
      {children}
    </View>
  );
}

export function Loading() {
  const theme = useTheme();
  return (
    <Centered>
      <ActivityIndicator color={theme.colors.brand} size="large" />
    </Centered>
  );
}
