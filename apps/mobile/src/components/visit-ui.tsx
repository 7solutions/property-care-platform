import { useState } from "react";
import { Alert, Image, Pressable, View } from "react-native";
import { interpolate } from "../../lib/format";
import { useTheme } from "../../lib/use-theme";
import { rejectionText } from "../../lib/visit/rejection";
import type { PhotoDraft } from "../../lib/visit/store";
import { syncState } from "../../lib/visit/view";
import { t } from "../services";
import { useSave } from "../save";
import { useVisit, useVisitService } from "../visit";
import { Banner, Button, Text } from "./ui";

/**
 * A row of choices (result, urgency); the chosen one is filled with the brand colour. A "danger"
 * option (Hitno) is red, so it is never mistaken for its neighbour.
 */
export function Choice<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: readonly { value: T; label: string; tone?: "danger" }[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
      {options.map((option) => {
        const selected = option.value === value;
        const accent = option.tone === "danger" ? theme.colors.danger : theme.colors.brand;
        const ink = option.tone === "danger" ? "dangerInk" : "ink";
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
              borderColor: selected
                ? accent
                : option.tone === "danger"
                  ? theme.colors.danger
                  : theme.colors.lineStrong,
              backgroundColor: selected
                ? accent
                : option.tone === "danger"
                  ? theme.colors.dangerSoft
                  : theme.colors.surfaceRaised,
              justifyContent: "center",
              opacity: disabled ? 0.6 : pressed ? 0.85 : 1,
            })}
          >
            <Text
              variant="label"
              color={selected ? (option.tone === "danger" ? "onDanger" : "onBrand") : ink}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Thumbnails of the photos kept on this phone; photos only on the server show as a tile. With
 * onRemove (before submit), each photo can be removed after a confirmation (decided 2026-12-14).
 */
export function PhotoStrip({
  photos,
  onRemove,
}: {
  photos: readonly PhotoDraft[];
  onRemove?: (photoId: string) => void;
}) {
  const theme = useTheme();
  if (photos.length === 0) return null;
  const tile = {
    width: theme.size.photoThumb,
    height: theme.size.photoThumb,
    borderRadius: theme.radius.sm,
  };
  const confirmRemove = (photoId: string) =>
    Alert.alert(t.visit.removePhotoTitle, t.visit.removePhotoMessage, [
      { text: t.visit.cancel, style: "cancel" },
      {
        text: t.visit.removePhotoConfirm,
        style: "destructive",
        onPress: () => onRemove?.(photoId),
      },
    ]);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
      {photos.map((photo) => (
        <View key={photo.id} style={{ gap: theme.space[1], alignItems: "center" }}>
          <PhotoTile photo={photo} tile={tile} />
          {onRemove ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.visit.removePhotoLabel}
              hitSlop={theme.space[2]}
              onPress={() => confirmRemove(photo.id)}
              style={{ minHeight: theme.size.touchTarget, justifyContent: "center" }}
            >
              <Text variant="label" color="dangerInk">
                {t.visit.removePhotoConfirm}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function PhotoTile({
  photo,
  tile,
}: {
  photo: PhotoDraft;
  tile: { width: number; height: number; borderRadius: number };
}) {
  const theme = useTheme();
  return photo.fileUri ? (
    <Image source={{ uri: photo.fileUri }} style={tile} accessibilityIgnoresInvertColors />
  ) : (
    <View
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
  );
}

/**
 * Whether the visit's changes have reached the server: waiting (no connection), refused
 * (with the reason in the technician's language and "send again"), the order no longer
 * assigned (the queue is stopped, the data stays on the phone until it is assigned back), or
 * cancelled (only then may the technician discard the data, after a confirmation).
 */
export function SyncBanner({ orderId }: { orderId: string }) {
  const theme = useTheme();
  const { service } = useVisitService();
  const runSave = useSave();
  const { draft, commands } = useVisit(orderId);
  const [busy, setBusy] = useState(false);
  const state = syncState(draft, commands);

  const retry = () => {
    setBusy(true);
    void runSave(() => service.retry(orderId)).finally(() => setBusy(false));
  };
  const retryButton = (
    <Button label={t.visit.sync.retry} variant="secondary" busy={busy} onPress={retry} />
  );

  const discard = () =>
    Alert.alert(t.visit.discardTitle, t.visit.discardMessage, [
      { text: t.visit.cancel, style: "cancel" },
      {
        text: t.visit.discardConfirm,
        style: "destructive",
        onPress: () => void runSave(() => service.discard(orderId)),
      },
    ]);

  if (state.blocked === "cancelled") {
    return (
      <View style={{ gap: theme.space[2] }}>
        <Banner tone="danger">{t.visit.cancelled}</Banner>
        <Button label={t.visit.discard} variant="secondary" onPress={discard} />
      </View>
    );
  }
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
              (command) => `• ${t.visit.command[command.type]}: ${rejectionText(command.error, t)}`,
            ),
          ].join("\n")}
        </Banner>
        {retryButton}
      </View>
    );
  }
  if (state.pending > 0) {
    const stopped = service.lastOutcome().stopped;
    const waiting = stopped === "connection" || stopped === "waiting" || stopped === "storage";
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
