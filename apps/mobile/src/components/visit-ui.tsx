import { useState } from "react";
import { Image, Pressable, View } from "react-native";
import { interpolate } from "../../lib/format";
import { useTheme } from "../../lib/use-theme";
import type { PhotoDraft } from "../../lib/visit/store";
import { syncState } from "../../lib/visit/view";
import { t } from "../services";
import { useVisit, useVisitService } from "../visit";
import { Banner, Button, Text } from "./ui";

/** A row of choices (result, urgency); the chosen one is filled with the brand colour. */
export function Choice<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => ({
              minHeight: theme.size.touchTarget,
              paddingHorizontal: theme.space[3],
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: selected ? theme.colors.brand : theme.colors.lineStrong,
              backgroundColor: selected ? theme.colors.brand : theme.colors.surfaceRaised,
              justifyContent: "center",
              opacity: disabled ? 0.6 : pressed ? 0.85 : 1,
            })}
          >
            <Text variant="label" color={selected ? "onBrand" : "ink"}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Thumbnails of the photos kept on this phone; photos only on the server show as a tile. */
export function PhotoStrip({ photos }: { photos: readonly PhotoDraft[] }) {
  const theme = useTheme();
  if (photos.length === 0) return null;
  const tile = {
    width: theme.size.photoThumb,
    height: theme.size.photoThumb,
    borderRadius: theme.radius.sm,
  };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
      {photos.map((photo) =>
        photo.fileUri ? (
          <Image
            key={photo.id}
            source={{ uri: photo.fileUri }}
            style={tile}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <View
            key={photo.id}
            style={{
              ...tile,
              backgroundColor: theme.colors.surfaceSunken,
              alignItems: "center",
              justifyContent: "center",
              padding: theme.space[1],
            }}
          >
            <Text variant="caption" color="inkMuted" style={{ textAlign: "center" }}>
              {t.visit.photoOnServer}
            </Text>
          </View>
        ),
      )}
    </View>
  );
}

/**
 * Whether the visit's changes have reached the server: waiting (no connection), refused
 * (with the reason and "send again"), or the order no longer assigned (the queue is stopped,
 * the data stays on the phone).
 */
export function SyncBanner({ orderId }: { orderId: string }) {
  const theme = useTheme();
  const { service } = useVisitService();
  const { draft, commands } = useVisit(orderId);
  const [busy, setBusy] = useState(false);
  const state = syncState(draft, commands);

  const retry = () => {
    setBusy(true);
    void service.retry(orderId).finally(() => setBusy(false));
  };
  const retryButton = (
    <Button label={t.visit.sync.retry} variant="secondary" busy={busy} onPress={retry} />
  );

  if (state.blocked) {
    return (
      <View style={{ gap: theme.space[2] }}>
        <Banner tone="danger">{t.visit.unassigned}</Banner>
        {retryButton}
      </View>
    );
  }
  if (state.failed.length > 0) {
    return (
      <View style={{ gap: theme.space[2] }}>
        <Banner tone="danger">
          {[
            interpolate(t.visit.sync.failed, { count: state.failed.length }),
            ...state.failed.map(
              (command) => `• ${t.visit.command[command.type]}: ${command.error?.message ?? ""}`,
            ),
          ].join("\n")}
        </Banner>
        {retryButton}
      </View>
    );
  }
  if (state.pending > 0) {
    const waiting = service.lastOutcome().stopped !== null;
    return (
      <Banner tone={waiting ? "warning" : "info"}>
        {[
          interpolate(t.visit.sync.pending, { count: state.pending }),
          waiting ? t.visit.sync.waiting : null,
        ]
          .filter(Boolean)
          .join("\n")}
      </Banner>
    );
  }
  return null;
}
