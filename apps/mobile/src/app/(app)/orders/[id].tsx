import type { FieldAccess, FieldOrderDetail } from "@pcp/shared";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, RefreshControl, ScrollView, View } from "react-native";
import { ApiError } from "../../../../lib/api/client";
import {
  formatShortDate,
  formatWindow,
  interpolate,
  isOverdue,
  navigationUrl,
  telUrl,
} from "../../../../lib/format";
import { useTheme } from "../../../../lib/use-theme";
import {
  Badge,
  Banner,
  Button,
  Card,
  Centered,
  Loading,
  Section,
  Text,
} from "../../../components/ui";
import { locale, t, useServices } from "../../../services";
import { useLoad } from "../../../use-load";

/** Order detail, read-only (FA-02..FA-04). Starting the visit comes with field app PR 2. */
export default function OrderScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { repository } = useServices();
  const load = useCallback(() => repository.getOrder(id), [repository, id]);
  const { data: order, error, loading, refreshing, refresh } = useLoad(load);

  if (loading) return <Loading />;
  if (!order) {
    return (
      <Centered>
        <Banner tone={error?.retryable ? "warning" : "danger"}>
          {error?.kind === "notFound"
            ? t.order.notFound
            : error?.retryable
              ? t.orders.offline
              : t.order.loadError}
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
      {error ? (
        <Banner tone={error.retryable ? "warning" : "danger"}>
          {error.retryable ? t.orders.offline : t.order.loadError}
        </Banner>
      ) : null}
      <Header order={order} />
      <Section title={t.order.instructions}>
        <Card>
          <Text>{order.description?.trim() || t.order.noInstructions}</Text>
        </Card>
      </Section>
      {order.hasAccessDetails ? <AccessDetails orderId={order.id} /> : null}
      <PropertyDetails order={order} />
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

function Header({ order }: { order: FieldOrderDetail }) {
  const theme = useTheme();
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
  | { status: "hidden" }
  | { status: "loading" }
  | { status: "shown"; access: FieldAccess }
  | { status: "failed"; message: string };

/**
 * Access details (decided 2026-12-09): fetched only on tap, each fetch audited on the server,
 * kept in this component's memory only (never on disk) and dropped when the screen closes.
 */
function AccessDetails({ orderId }: { orderId: string }) {
  const theme = useTheme();
  const { repository } = useServices();
  const [state, setState] = useState<AccessState>({ status: "hidden" });

  // Forget the details when the screen closes (unmount) or shows another order.
  useEffect(() => () => setState({ status: "hidden" }), [orderId]);

  async function show() {
    setState({ status: "loading" });
    try {
      setState({ status: "shown", access: await repository.getAccess(orderId) });
    } catch (error) {
      const message =
        error instanceof ApiError && error.kind === "notFound"
          ? t.order.access.unavailable
          : error instanceof ApiError && error.retryable
            ? t.orders.offline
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
