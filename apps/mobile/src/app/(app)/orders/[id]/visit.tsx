import {
  answerResults,
  findingUrgencies,
  type AnswerResult,
  type FieldOrderDetail,
  type FindingUrgency,
} from "@pcp/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, Switch, View } from "react-native";
import { interpolate } from "../../../../../lib/format";
import { useTheme } from "../../../../../lib/use-theme";
import type { AnswerDraft, VisitDraft } from "../../../../../lib/visit/store";
import {
  answerOf,
  checklistGroups,
  metersDone,
  photosOf,
  isLocked,
} from "../../../../../lib/visit/view";
import { useVisitCamera } from "../../../../camera";
import {
  Banner,
  Button,
  Card,
  Centered,
  Field,
  Loading,
  Section,
  Text,
} from "../../../../components/ui";
import { Choice, PhotoStrip, SyncBanner } from "../../../../components/visit-ui";
import { loadErrorText } from "../../../../error-text";
import { useSave } from "../../../../save";
import { CallOfficeButton, promptUrgentCall, useOfficePhone } from "../../../../office";
import { t } from "../../../../services";
import { useVisitOrder } from "../../../../use-visit-order";
import { useVisit, useVisitService } from "../../../../visit";

const resultOptions = answerResults.map((value) => ({ value, label: t.visit.result[value] }));
const urgencyOptions = findingUrgencies.map((value) => ({
  value,
  label: t.visit.urgencyLevel[value],
}));

/**
 * The checklist by room (FA-12..FA-21): OK / issue / couldn't check, a note and urgency for an
 * issue, "resolved on site", photos. Every change is saved on the phone at once and sent when
 * there is a connection.
 */
export default function VisitScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, error, loading } = useVisitOrder(id);
  const visit = useVisit(id);
  const camera = useVisitCamera(id);

  if (loading || visit.loading) return <Loading />;
  if (!order) {
    return (
      <Centered>
        <Banner tone="danger">{loadErrorText(error, t.order.loadError)}</Banner>
      </Centered>
    );
  }
  if (!visit.draft) {
    return (
      <Centered>
        <Text color="inkSecondary">{t.visit.notStarted}</Text>
      </Centered>
    );
  }

  const locked = isLocked(visit.draft, visit.commands);
  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[5] }}
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: order.property.name }} />
      <SyncBanner orderId={id} />
      {checklistGroups(order.checklist, order.rooms).map((group) => (
        <Section key={group.roomId ?? "general"} title={group.roomName ?? t.visit.general}>
          {group.items.map((item) => (
            <ItemCard
              key={`${item.id}/${group.roomId ?? ""}`}
              orderId={id}
              item={item}
              roomId={group.roomId}
              draft={visit.draft!}
              locked={locked}
              camera={camera}
            />
          ))}
        </Section>
      ))}
      <View style={{ gap: theme.space[3] }}>
        {order.meters.length > 0 ? (
          <Button
            label={interpolate(t.visit.metersProgress, {
              done: metersDone(order, visit.draft),
              total: order.meters.length,
            })}
            variant="secondary"
            onPress={() => router.push(`/orders/${id}/meters`)}
          />
        ) : null}
        <Button label={t.visit.finish} onPress={() => router.push(`/orders/${id}/finish`)} />
      </View>
    </ScrollView>
  );
}

function ItemCard({
  orderId,
  item,
  roomId,
  draft,
  locked,
  camera,
}: {
  orderId: string;
  item: FieldOrderDetail["checklist"][number];
  roomId: string | null;
  draft: VisitDraft;
  locked: boolean;
  camera: ReturnType<typeof useVisitCamera>;
}) {
  const theme = useTheme();
  const { service } = useVisitService();
  const runSave = useSave();
  const officePhone = useOfficePhone();
  const saved = answerOf(draft, item.id, roomId);
  const photos = photosOf(draft, item.id, roomId);
  const key = `${item.id}/${roomId ?? ""}`;

  // An issue is sent only with its note (the server requires one), so it is chosen here first.
  const [result, setResult] = useState<AnswerResult | null>(saved?.result ?? null);
  const [note, setNote] = useState(saved?.note ?? "");
  // A newer saved answer (another card, a take-over) replaces what is shown.
  const savedKey = `${saved?.result ?? ""}|${saved?.note ?? ""}`;
  const [shownKey, setShownKey] = useState(savedKey);
  if (shownKey !== savedKey) {
    setShownKey(savedKey);
    setResult(saved?.result ?? null);
    setNote(saved?.note ?? "");
  }

  const save = (change: Partial<AnswerDraft>) => {
    const next: AnswerDraft = {
      itemId: item.id,
      roomId,
      result: result ?? "ok",
      note: note.trim() || null,
      urgency: saved?.urgency ?? null,
      resolvedOnSite: saved?.resolvedOnSite ?? false,
      ...change,
    };
    if (next.result === "issue") {
      if (!next.note) return;
      next.urgency = next.urgency ?? "normal";
    } else {
      next.urgency = null;
      next.resolvedOnSite = false;
    }
    // Not stored: the card shows the stored answer again unless the technician retries.
    void runSave(
      () => service.answer(orderId, next),
      () => {
        setResult(saved?.result ?? null);
        setNote(saved?.note ?? "");
      },
    );
  };

  /** Recorded on the finding's alert in the portal (FA-32), after the answer that raised it. */
  const recordCall = () => void runSave(() => service.urgentCall(orderId, item.id, roomId));

  const chooseUrgency = (urgency: FindingUrgency) => {
    save({ urgency });
    if (urgency === "urgent" && saved?.urgency !== "urgent") {
      promptUrgentCall(officePhone, recordCall);
    }
  };

  const choose = (value: AnswerResult) => {
    setResult(value);
    if (value !== "issue") save({ result: value, note: note.trim() || null });
    else if (note.trim()) save({ result: value });
  };

  const isIssue = result === "issue";
  const issueUnsaved = isIssue && saved?.result !== "issue";
  const noteChanged = (note.trim() || null) !== (saved?.note ?? null);
  const photoMissing =
    item.photoRequired && saved !== null && saved.result !== "not_possible" && photos.length === 0;

  return (
    <Card>
      <Text variant="bodyLg">{item.text}</Text>
      {item.photoRequired ? (
        <Text variant="caption" color={photoMissing ? "dangerInk" : "inkMuted"}>
          {t.visit.photoRequired}
        </Text>
      ) : null}
      <Choice options={resultOptions} value={result} onChange={choose} disabled={locked} />
      {isIssue || result === "not_possible" ? (
        <Field
          label={t.visit.note}
          placeholder={t.visit.notePlaceholder}
          value={note}
          onChangeText={setNote}
          editable={!locked}
          multiline
        />
      ) : null}
      {(isIssue || result === "not_possible") && !locked && (noteChanged || issueUnsaved) ? (
        <View style={{ gap: theme.space[2] }}>
          {isIssue && !note.trim() ? <Banner tone="warning">{t.visit.noteRequired}</Banner> : null}
          <Button
            label={t.visit.saveNote}
            variant="secondary"
            disabled={isIssue && !note.trim()}
            onPress={() => save({ result: result!, note: note.trim() || null })}
          />
        </View>
      ) : null}
      {isIssue && saved?.result === "issue" ? (
        <View style={{ gap: theme.space[2] }}>
          <Text variant="label" color="inkSecondary">
            {t.visit.urgency}
          </Text>
          <Choice
            options={urgencyOptions}
            value={saved.urgency ?? "normal"}
            onChange={chooseUrgency}
            disabled={locked}
          />
          {saved.urgency === "urgent" ? (
            <View style={{ gap: theme.space[2] }}>
              <Banner tone="danger">{t.office.urgentBanner}</Banner>
              {/* After submit the order is closed: the call can still be made, not recorded. */}
              <CallOfficeButton
                phone={officePhone}
                variant="danger"
                onCall={locked ? undefined : recordCall}
              />
            </View>
          ) : null}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              minHeight: theme.size.touchTarget,
            }}
          >
            <Text>{t.visit.resolvedOnSite}</Text>
            <Switch
              accessibilityLabel={t.visit.resolvedOnSite}
              value={saved.resolvedOnSite}
              disabled={locked}
              onValueChange={(resolvedOnSite) => save({ resolvedOnSite })}
              trackColor={{ true: theme.colors.brand, false: theme.colors.lineStrong }}
              thumbColor={theme.colors.surfaceRaised}
            />
          </View>
        </View>
      ) : null}
      <PhotoStrip
        photos={photos}
        onRemove={
          locked
            ? undefined
            : (photoId) => void runSave(() => service.removePhoto(orderId, photoId))
        }
      />
      {saved && !locked ? (
        <Button
          label={t.visit.addPhoto}
          variant="secondary"
          busy={camera.busyKey === key}
          onPress={() => void camera.take(key, { itemId: item.id, roomId, meterId: null })}
        />
      ) : null}
    </Card>
  );
}
