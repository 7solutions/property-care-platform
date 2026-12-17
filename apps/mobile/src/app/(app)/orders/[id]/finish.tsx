import { defaultTimeSpentMinutes, maxTimeSpentMinutes } from "@pcp/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { interpolate } from "../../../../../lib/format";
import { useTheme } from "../../../../../lib/use-theme";
import type { CommandError } from "../../../../../lib/visit/store";
import {
  isLocked,
  missingLines,
  serverMissingLines,
  type MissingLine,
} from "../../../../../lib/visit/view";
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
import { SyncBanner } from "../../../../components/visit-ui";
import { loadErrorText } from "../../../../error-text";
import { quietly, useSave } from "../../../../save";
import { t } from "../../../../services";
import { useVisitOrder } from "../../../../use-visit-order";
import { useVisit, useVisitService } from "../../../../visit";

/**
 * Finishing the visit: what is still missing (the server checks the same again and its list is
 * shown when it refuses), the time spent, then the report is queued. It is sent at once with a
 * connection, otherwise as soon as there is one.
 */
export default function FinishScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, error, loading } = useVisitOrder(id);
  const visit = useVisit(id);
  const { service } = useVisitService();
  const runSave = useSave();
  const [typed, setMinutes] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [queuedHere, setQueuedHere] = useState(false);
  const [refusal, setRefusal] = useState<CommandError | null>(null);

  const { draft } = visit;
  const minutes =
    typed ??
    (draft
      ? String(draft.timeSpentMinutes ?? defaultTimeSpentMinutes(draft.startedAt, new Date()))
      : "");
  useEffect(() => {
    quietly(service.lastSubmitError(id), setRefusal);
  }, [service, id, visit.commands]);

  if (loading || visit.loading) return <Loading />;
  if (!order) {
    return (
      <Centered>
        <Banner tone="danger">{loadErrorText(error, t.order.loadError)}</Banner>
      </Centered>
    );
  }

  // Accepted by the server: the phone's draft is removed once nothing else waits.
  const sent = draft?.submittedAt != null || (queuedHere && !draft);
  if (sent || !draft) {
    return (
      <Centered>
        <Text variant="headingSm" style={{ textAlign: "center" }}>
          {sent ? t.visit.submitted : t.visit.notStarted}
        </Text>
        {sent ? <SyncBanner orderId={id} /> : null}
        <Button label={t.visit.backToList} onPress={() => router.dismissTo("/")} />
      </Centered>
    );
  }

  const submitting = isLocked(draft, visit.commands) && draft.blocked === null;
  const missing = missingLines(order, draft);
  const fromServer = serverMissingLines(order, refusal);

  const submit = () => {
    const value = Number(minutes.trim());
    const ok = /^\d+$/.test(minutes.trim()) && value <= maxTimeSpentMinutes;
    setInvalid(!ok);
    if (!ok) return;
    setQueuedHere(true);
    void runSave(
      () => service.submit(id, value),
      () => setQueuedHere(false),
    );
  };

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[5] }}
      keyboardShouldPersistTaps="handled"
    >
      <SyncBanner orderId={id} />
      {fromServer && fromServer.length > 0 ? (
        <Section title={t.visit.missingTitle}>
          <MissingList lines={fromServer} tone="danger" />
        </Section>
      ) : null}
      <Section title={missing.length > 0 ? t.visit.missingTitle : t.visit.finishTitle}>
        {missing.length > 0 ? (
          <MissingList lines={missing} tone="warning" />
        ) : (
          <Card>
            <Text>{t.visit.complete}</Text>
          </Card>
        )}
      </Section>
      <View style={{ gap: theme.space[3] }}>
        <Field
          label={t.visit.timeSpent}
          value={minutes}
          onChangeText={(value) => {
            setMinutes(value);
            setInvalid(false);
          }}
          keyboardType="number-pad"
          editable={!submitting}
        />
        {invalid ? <Banner tone="danger">{t.visit.timeInvalid}</Banner> : null}
        {submitting ? (
          <Banner tone="info">{t.visit.submitting}</Banner>
        ) : (
          <Button
            label={t.visit.submit}
            disabled={missing.length > 0 || draft.blocked !== null}
            onPress={submit}
          />
        )}
      </View>
    </ScrollView>
  );
}

function MissingList({ lines, tone }: { lines: MissingLine[]; tone: "warning" | "danger" }) {
  return (
    <Banner tone={tone}>
      {lines
        .map((line) => {
          if (line.kind === "meterPhoto") {
            const meter = line.text || (line.meterType ? t.property.meter[line.meterType] : "");
            return `• ${interpolate(t.visit.missingMeterPhoto, { meter })}`;
          }
          const item = line.roomName ? `${line.text} (${line.roomName})` : line.text;
          const template = line.kind === "answer" ? t.visit.missingAnswer : t.visit.missingPhoto;
          return `• ${interpolate(template, { item })}`;
        })
        .join("\n")}
    </Banner>
  );
}
