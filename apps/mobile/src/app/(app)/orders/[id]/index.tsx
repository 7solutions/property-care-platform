import { distanceMeters, startTooFar, type FieldAccess, type FieldOrderDetail } from "@pcp/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, AppState, Linking, RefreshControl, ScrollView, View } from "react-native";
import { ApiError, problemOf } from "../../../../../lib/api/client";
import {
  formatShortDate,
  formatWindow,
  interpolate,
  isOverdue,
  navigationUrl,
  telUrl,
} from "../../../../../lib/format";
import type { CachedHistory } from "../../../../../lib/offline/history";
import { officeFieldsText } from "../../../../../lib/offline/notice";
import type { OfficeField } from "../../../../../lib/offline/orders";
import { useTheme } from "../../../../../lib/use-theme";
import { accessHideReason, accessTimeLeftMs } from "../../../../../lib/visit/access";
import { isOrderOpen } from "../../../../../lib/visit/answer";
import {
  Badge,
  Banner,
  Button,
  Card,
  Centered,
  Loading,
  Section,
  Text,
} from "../../../../components/ui";
import { SyncBanner } from "../../../../components/visit-ui";
import { currentPosition, type Position } from "../../../../device";
import { loadErrorText } from "../../../../error-text";
import { CallOfficeButton, useOfficePhone } from "../../../../office";
import { quietly, useSave } from "../../../../save";
import { locale, t, useServices } from "../../../../services";
import { useOrderDetail, useSyncTick } from "../../../../use-visit-order";
import { useVisit, useVisitService } from "../../../../visit";

/**
 * Order detail (FA-02..FA-04) and the start of the visit (FA-11), from the phone's copy of the
 * orders, so it opens without a connection. What the office changed since the technician last
 * looked is shown on top until dismissed (docs/fsd.md §7: the office's data wins).
 */
export default function OrderScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, error, loading, refreshing, refresh, stale } = useOrderDetail(id);

  if (loading) return <Loading />;
  if (!order) {
    return (
      <Centered>
        <Banner tone={error?.retryable ? "warning" : "danger"}>
          {error?.kind === "notFound" ? t.order.notFound : loadErrorText(error, t.order.loadError)}
        </Banner>
        {error?.kind === "notFound" ? null : (
          <Button label={t.orders.retry} variant="secondary" onPress={refresh} busy={refreshing} />
        )}
      </Centered>
    );
  }

  return (
    <ScrollView
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[theme.colors.brand]} />
      }
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[5] }}
    >
      <Stack.Screen options={{ title: order.property.name }} />
      {stale && problemOf(stale) !== "other" ? (
        <Banner tone="warning">{t.order.offlineCopy}</Banner>
      ) : null}
      <OfficeChangeBanner orderId={order.id} />
      <Header order={order} />
      <VisitPanel order={order} />
      <Section title={t.order.instructions}>
        <Card>
          <Text>{order.description?.trim() || t.order.noInstructions}</Text>
        </Card>
      </Section>
      {order.hasAccessDetails ? <AccessDetails orderId={order.id} status={order.status} /> : null}
      <PropertyDetails order={order} />
      {isOrderOpen(order.status) ? <History orderId={order.id} status={order.status} /> : null}
      <Section title={t.order.checklist}>
        <Card>
          {order.checklist.length === 0 ? <Text color="inkMuted">{t.order.none}</Text> : null}
          {order.checklist.map((item, index) => (
            <View key={item.id} style={{ gap: theme.space[1] }}>
              <Text>
                {index + 1}. {item.text}
              </Text>
              {item.photoRequired || item.perRoom ? (
                <Text variant="caption" color="inkMuted">
                  {[
                    item.photoRequired ? t.order.photoRequired : null,
                    item.perRoom ? t.order.perRoom : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              ) : null}
            </View>
          ))}
        </Card>
      </Section>
      <Section title={t.order.meters}>
        <Card>
          {order.meters.length === 0 ? <Text color="inkMuted">{t.order.none}</Text> : null}
          {order.meters.map((meter) => (
            <View key={meter.id} style={{ gap: theme.space[1] }}>
              <Text>
                {meter.label || t.property.meter[meter.meterType]} ({meter.unit})
              </Text>
              {meter.serialNumber ? (
                <Text variant="caption" color="inkMuted">
                  {interpolate(t.order.serial, { serial: meter.serialNumber })}
                </Text>
              ) : null}
            </View>
          ))}
        </Card>
      </Section>
    </ScrollView>
  );
}

/**
 * Start or continue the visit. Starting asks for the position first and warns beyond 200 m
 * (FA-11) or without a position; the technician may start anyway. A visit started on another
 * phone (or before a reinstall) is taken over from the server's report.
 */
function VisitPanel({ order }: { order: FieldOrderDetail }) {
  const theme = useTheme();
  const router = useRouter();
  const { repository } = useServices();
  const { service } = useVisitService();
  const { draft, loading } = useVisit(order.id);
  const runSave = useSave();
  const [busy, setBusy] = useState<"locating" | "loading" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const visitPath = `/orders/${order.id}/visit` as const;

  if (loading) return null;

  async function begin(position: Position | null) {
    await service.start(order.id, position);
    await service.saveOrderSnapshot(order.id, order);
    router.push(visitPath);
  }

  function confirm(title: string, message: string, position: Position | null) {
    Alert.alert(title, message, [
      { text: t.visit.cancel, style: "cancel" },
      { text: t.visit.startAnyway, onPress: () => void runSave(() => begin(position)) },
    ]);
  }

  async function start() {
    setBusy("locating");
    try {
      const position = await currentPosition();
      if (!position) {
        confirm(t.visit.noPositionTitle, t.visit.noPositionMessage, null);
      } else if (startTooFar(order.property, position)) {
        const distance = Math.round(
          distanceMeters(
            { latitude: order.property.latitude!, longitude: order.property.longitude! },
            position,
          ),
        );
        confirm(t.visit.farTitle, interpolate(t.visit.farMessage, { distance }), position);
      } else {
        await runSave(() => begin(position));
      }
    } finally {
      setBusy(null);
    }
  }

  /** In progress on the server but not on this phone: the server's answers become the draft. */
  async function takeOver() {
    setBusy("loading");
    setFailure(null);
    try {
      await service.adopt(order.id, await repository.getReport(order.id));
      await service.saveOrderSnapshot(order.id, order);
      router.push(visitPath);
    } catch (error) {
      setFailure(
        error instanceof ApiError ? loadErrorText(error, t.order.loadError) : t.order.loadError,
      );
    } finally {
      setBusy(null);
    }
  }

  const open = draft !== null && draft.submittedAt === null;
  const canStart = !draft && order.status === "scheduled";
  const canTakeOver = !draft && order.status === "in_progress";
  if (!draft && !canStart && !canTakeOver) return null;

  return (
    <View style={{ gap: theme.space[2] }}>
      {draft ? <SyncBanner orderId={order.id} /> : null}
      {failure ? <Banner tone="danger">{failure}</Banner> : null}
      {open ? <Button label={t.visit.continue} onPress={() => router.push(visitPath)} /> : null}
      {canStart ? (
        <Button
          label={busy === "locating" ? t.visit.locating : t.visit.start}
          busy={busy !== null}
          onPress={() => void start()}
        />
      ) : null}
      {canTakeOver ? (
        <Button label={t.visit.continue} busy={busy !== null} onPress={() => void takeOver()} />
      ) : null}
    </View>
  );
}

/** "Kancelarija je promijenila nalog": what changed, until the technician dismisses it. */
function OfficeChangeBanner({ orderId }: { orderId: string }) {
  const theme = useTheme();
  const { repository } = useVisitService();
  const tick = useSyncTick();
  const [fields, setFields] = useState<OfficeField[] | null>(null);

  useEffect(() => {
    let active = true;
    quietly(repository.officeChange(orderId), (value) => {
      if (active) setFields(value);
    });
    return () => {
      active = false;
    };
  }, [repository, orderId, tick]);

  if (!fields) return null;
  const dismiss = () => {
    setFields(null);
    quietly(repository.dismissOfficeChange(orderId), () => {});
  };
  return (
    <View style={{ gap: theme.space[2] }}>
      <Banner tone="info">{`${t.order.officeChange.title}\n${officeFieldsText(fields, t)}`}</Banner>
      <Button label={t.order.officeChange.dismiss} variant="secondary" onPress={dismiss} />
    </View>
  );
}

function Header({ order }: { order: FieldOrderDetail }) {
  const theme = useTheme();
  const officePhone = useOfficePhone();
  const window = formatWindow(order.windowFrom, order.windowTo);
  const address = [
    order.property.street,
    [order.property.postalCode, order.property.city].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <View style={{ gap: theme.space[3] }}>
      <View style={{ gap: theme.space[1] }}>
        <Text variant="label" color="brand">
          {t.workOrder.type[order.type]} · {t.workOrder.status[order.status]}
        </Text>
        <Text variant="headingLg" accessibilityRole="header">
          {order.property.name}
        </Text>
        <Text color="inkSecondary">{address}</Text>
        <Text variant="label" color="inkSecondary">
          {order.windowFrom && window
            ? `${formatShortDate(order.windowFrom, locale)} · ${window}`
            : t.orders.noWindow}
        </Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
        {isOverdue(order, new Date()) ? <Badge label={t.orders.overdue} tone="warning" /> : null}
        {order.priority === "urgent" || order.priority === "high" ? (
          <Badge
            label={t.workOrder.priority[order.priority]}
            tone={order.priority === "urgent" ? "danger" : "warning"}
          />
        ) : null}
      </View>
      <Button
        label={t.order.navigate}
        variant="secondary"
        onPress={() => void Linking.openURL(navigationUrl(order.property))}
      />
      <CallOfficeButton phone={officePhone} />
    </View>
  );
}

function PropertyDetails({ order }: { order: FieldOrderDetail }) {
  const theme = useTheme();
  const { property } = order;
  return (
    <>
      {property.notes?.trim() ? (
        <Section title={t.order.propertyNotes}>
          <Card>
            <Text>{property.notes}</Text>
          </Card>
        </Section>
      ) : null}
      <Section title={t.order.features}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
          <Badge label={t.property.type[property.type]} tone="brand" />
          {property.features.map((feature) => (
            <Badge key={feature} label={t.property.feature[feature]} />
          ))}
        </View>
      </Section>
      <Section title={t.order.rooms}>
        <Card>
          {order.rooms.length === 0 ? (
            <Text color="inkMuted">{t.order.none}</Text>
          ) : (
            <Text>{order.rooms.map((room) => room.name).join(", ")}</Text>
          )}
        </Card>
      </Section>
    </>
  );
}

type AccessState =
  | { status: "hidden"; autoHidden?: boolean }
  | { status: "loading" }
  | { status: "shown"; access: FieldAccess; shownAt: number }
  | { status: "failed"; message: string };

/**
 * Access details (decided 2026-12-09): fetched only on tap, each fetch audited on the server,
 * kept in this component's memory only (never on disk) and dropped when the screen closes.
 * Field app PR 4: also dropped after 10 minutes, when the app leaves the front and when the
 * order is no longer open (lib/visit/access.ts); signing out unmounts the screen.
 */
function AccessDetails({ orderId, status }: { orderId: string; status: string }) {
  const theme = useTheme();
  const { repository } = useServices();
  const [state, setState] = useState<AccessState>({ status: "hidden" });
  const shownAt = state.status === "shown" ? state.shownAt : null;

  // Forget the details when the screen closes (unmount) or shows another order.
  useEffect(() => () => setState({ status: "hidden" }), [orderId]);

  useEffect(() => {
    if (shownAt === null) return;
    const hideIfDue = (appState = AppState.currentState) => {
      if (accessHideReason({ shownAt, now: Date.now(), appState, status })) {
        setState({ status: "hidden", autoHidden: true });
      }
    };
    const timer = setTimeout(() => hideIfDue(), accessTimeLeftMs(shownAt, Date.now()));
    // An order closed by a sync while shown: checked at once.
    const check = setTimeout(() => hideIfDue(), 0);
    const subscription = AppState.addEventListener("change", (next) => hideIfDue(next));
    return () => {
      clearTimeout(timer);
      clearTimeout(check);
      subscription.remove();
    };
  }, [shownAt, status]);

  async function show() {
    setState({ status: "loading" });
    try {
      const access = await repository.getAccess(orderId);
      setState({ status: "shown", access, shownAt: Date.now() });
    } catch (error) {
      const message =
        error instanceof ApiError && error.kind === "notFound"
          ? t.order.access.unavailable
          : error instanceof ApiError
            ? loadErrorText(error, t.order.access.error)
            : t.order.access.error;
      setState({ status: "failed", message });
    }
  }

  return (
    <Section title={t.order.access.title}>
      {state.status === "shown" ? (
        <Card>
          <AccessLine label={t.order.access.keyLocation} value={state.access.keyLocation} />
          <AccessLine label={t.order.access.doorCode} value={state.access.doorCode} />
          <AccessLine label={t.order.access.alarmCode} value={state.access.alarmCode} />
          <AccessLine
            label={t.order.access.neighbour}
            value={
              [state.access.neighbourName, state.access.neighbourPhone]
                .filter(Boolean)
                .join(", ") || null
            }
          />
          <AccessLine label={t.order.access.notes} value={state.access.notes} />
          {telUrl(state.access.neighbourPhone) ? (
            <Button
              label={interpolate(t.order.access.call, {
                name: state.access.neighbourName || t.order.access.neighbour,
              })}
              variant="secondary"
              onPress={() => void Linking.openURL(telUrl(state.access.neighbourPhone)!)}
            />
          ) : null}
          <Button
            label={t.order.access.hide}
            variant="secondary"
            onPress={() => setState({ status: "hidden" })}
          />
        </Card>
      ) : (
        <View style={{ gap: theme.space[2] }}>
          {state.status === "failed" ? <Banner tone="danger">{state.message}</Banner> : null}
          {state.status === "hidden" && state.autoHidden ? (
            <Banner tone="info">{t.order.access.autoHidden}</Banner>
          ) : null}
          <Button
            label={t.order.access.show}
            onPress={() => void show()}
            busy={state.status === "loading"}
          />
          <Text variant="caption" color="inkMuted">
            {t.order.access.hint}
          </Text>
        </View>
      )}
    </Section>
  );
}

function AccessLine({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <View>
      <Text variant="caption" color="inkMuted">
        {label}
      </Text>
      <Text variant="bodyLg" selectable>
        {value}
      </Text>
    </View>
  );
}

/**
 * The property's last published visits (field app PR 4): findings and meter readings from the
 * phone's copy, so they show without a connection. No prices, notes or names.
 */
function History({ orderId, status }: { orderId: string; status: string }) {
  const theme = useTheme();
  const { repository } = useVisitService();
  const tick = useSyncTick();
  const [history, setHistory] = useState<CachedHistory | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    quietly(repository.history(orderId, status), (value) => {
      if (active) setHistory(value);
    });
    return () => {
      active = false;
    };
  }, [repository, orderId, status, tick]);

  if (history === undefined) return null;
  return (
    <Section title={t.order.history.title}>
      {history === null ? (
        <Text color="inkMuted">{t.order.history.notLoaded}</Text>
      ) : history.visits.length === 0 ? (
        <Text color="inkMuted">{t.order.history.none}</Text>
      ) : (
        history.visits.map((visit) => (
          <Card key={visit.id}>
            <Text variant="label" color="brand">
              {t.workOrder.type[visit.type]}
              {visit.completedAt ? ` · ${formatShortDate(visit.completedAt, locale)}` : ""}
            </Text>
            {visit.findings.length === 0 ? (
              <Text color="inkMuted">{t.order.history.noFindings}</Text>
            ) : (
              visit.findings.map((finding, index) => (
                <View key={index} style={{ gap: theme.space[1] }}>
                  <Text>
                    {[finding.itemLabel, finding.roomName].filter(Boolean).join(" · ") ||
                      t.visit.result[finding.result]}
                  </Text>
                  <Text variant="caption" color="inkMuted">
                    {[
                      t.visit.result[finding.result],
                      finding.urgency ? t.visit.urgencyLevel[finding.urgency] : null,
                      finding.resolvedOnSite ? t.order.history.resolved : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {finding.note ? <Text color="inkSecondary">{finding.note}</Text> : null}
                </View>
              ))
            )}
            {visit.readings.length > 0 ? (
              <View style={{ gap: theme.space[1] }}>
                <Text variant="caption" color="inkMuted">
                  {t.order.history.readings}
                </Text>
                {visit.readings.map((reading) => (
                  <Text key={reading.meterId}>
                    {reading.label || t.property.meter[reading.meterType]}: {reading.value}{" "}
                    {reading.unit}
                    {reading.warning ? ` · ${t.visit.warning[reading.warning]}` : ""}
                  </Text>
                ))}
              </View>
            ) : null}
          </Card>
        ))
      )}
      {history ? (
        <Text variant="caption" color="inkMuted">
          {interpolate(t.order.history.asOf, { date: formatShortDate(history.fetchedAt, locale) })}
        </Text>
      ) : null}
    </Section>
  );
}
