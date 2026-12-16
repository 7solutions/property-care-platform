import type { FieldOrderDetail } from "@pcp/shared";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { formatShortDate, interpolate } from "../../../../../lib/format";
import { useTheme } from "../../../../../lib/use-theme";
import type { VisitDraft } from "../../../../../lib/visit/store";
import { isLocked, parseReading } from "../../../../../lib/visit/view";
import { useVisitCamera } from "../../../../camera";
import { Banner, Button, Card, Centered, Field, Loading, Text } from "../../../../components/ui";
import { PhotoStrip, SyncBanner } from "../../../../components/visit-ui";
import { loadErrorText } from "../../../../error-text";
import { useSave } from "../../../../save";
import { locale, t } from "../../../../services";
import { useVisitOrder } from "../../../../use-visit-order";
import { useVisit, useVisitService } from "../../../../visit";

/**
 * Meter readings (FA-25, FA-26): one reading per meter and visit, with its photo. The warning
 * (lower than before, unusually high use) is shown at once from the meter's last readings, by
 * the same rule as the server.
 */
export default function MetersScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, error, loading } = useVisitOrder(id);
  const visit = useVisit(id);
  const camera = useVisitCamera(id);

  if (loading || visit.loading) return <Loading />;
  if (!order || !visit.draft) {
    return (
      <Centered>
        <Banner tone="danger">
          {order ? t.visit.notStarted : loadErrorText(error, t.order.loadError)}
        </Banner>
      </Centered>
    );
  }
  const locked = isLocked(visit.draft, visit.commands);
  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[4] }}
      keyboardShouldPersistTaps="handled"
    >
      <SyncBanner orderId={id} />
      {order.meters.length === 0 ? <Text color="inkMuted">{t.order.none}</Text> : null}
      {order.meters.map((meter) => (
        <MeterCard
          key={meter.id}
          orderId={id}
          meter={meter}
          draft={visit.draft!}
          locked={locked}
          camera={camera}
        />
      ))}
    </ScrollView>
  );
}

const shown = (value: number) => value.toLocaleString(locale === "en" ? "en-GB" : "de-DE");

function MeterCard({
  orderId,
  meter,
  draft,
  locked,
  camera,
}: {
  orderId: string;
  meter: FieldOrderDetail["meters"][number];
  draft: VisitDraft;
  locked: boolean;
  camera: ReturnType<typeof useVisitCamera>;
}) {
  const theme = useTheme();
  const { service } = useVisitService();
  const runSave = useSave();
  const reading = draft.readings.find((r) => r.meterId === meter.id) ?? null;
  const photos = draft.photos.filter((p) => p.meterId === meter.id);
  const [text, setText] = useState(reading ? String(reading.value).replace(".", ",") : "");
  const [invalid, setInvalid] = useState(false);
  const [shownValue, setShownValue] = useState(reading?.value ?? null);
  if (reading && shownValue !== reading.value) {
    setShownValue(reading.value);
    setText(String(reading.value).replace(".", ","));
  }

  const last = meter.history[0];
  const label = `${meter.label || t.property.meter[meter.meterType]} (${meter.unit})`;

  const save = (photoId: string | null) => {
    const value = parseReading(text);
    setInvalid(value === null);
    if (value === null) return;
    void runSave(() => service.saveReading(orderId, meter, value, photoId));
  };
  const latestPhoto = () => photos.at(-1)?.id ?? null;

  return (
    <Card>
      <Text variant="headingSm">{label}</Text>
      {meter.serialNumber ? (
        <Text variant="caption" color="inkMuted">
          {interpolate(t.order.serial, { serial: meter.serialNumber })}
        </Text>
      ) : null}
      <Text color="inkSecondary">
        {last
          ? interpolate(t.visit.lastReading, {
              value: shown(last.value),
              unit: meter.unit,
              date: formatShortDate(last.readAt, locale),
            })
          : t.visit.noHistory}
      </Text>
      <Field
        label={t.visit.reading}
        value={text}
        onChangeText={(value) => {
          setText(value);
          setInvalid(false);
        }}
        keyboardType="decimal-pad"
        editable={!locked}
      />
      {invalid ? <Banner tone="danger">{t.visit.invalidNumber}</Banner> : null}
      {reading ? (
        <Text variant="label" color="success">
          {interpolate(t.visit.readingSaved, { value: shown(reading.value), unit: meter.unit })}
        </Text>
      ) : null}
      {reading?.warning ? <Banner tone="warning">{t.visit.warning[reading.warning]}</Banner> : null}
      <PhotoStrip
        photos={photos}
        onRemove={
          locked
            ? undefined
            : (photoId) => void runSave(() => service.removePhoto(orderId, photoId))
        }
      />
      {reading && !reading.photoId ? (
        <Text variant="caption" color="dangerInk">
          {t.visit.meterPhotoRequired}
        </Text>
      ) : null}
      {locked ? null : (
        <View style={{ gap: theme.space[2] }}>
          <Button
            label={t.visit.meterPhoto}
            variant="secondary"
            busy={camera.busyKey === meter.id}
            onPress={() =>
              void camera
                .take(meter.id, { itemId: null, roomId: null, meterId: meter.id })
                .then((photoId) => {
                  // A reading already saved gets the new photo; otherwise it comes with the save.
                  if (photoId && reading && parseReading(text) !== null) save(photoId);
                })
            }
          />
          <Button
            label={t.visit.saveReading}
            disabled={!text.trim()}
            onPress={() => save(latestPhoto())}
          />
        </View>
      )}
    </Card>
  );
}
