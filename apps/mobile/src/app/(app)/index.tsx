import {
  PROPERTY_TIME_ZONE,
  formatDisplayDateTime,
  groupFieldOrders,
  localDate,
  routeNavigationUrl,
  type FieldOrderSummary,
} from "@pcp/shared";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Linking, RefreshControl, SectionList, View } from "react-native";
import { problemOf } from "../../../lib/api/client";
import { formatDay, interpolate } from "../../../lib/format";
import { remainingStops, todayRoute, type TodayStop } from "../../../lib/map/route";
import { useTheme } from "../../../lib/use-theme";
import { OrderRow } from "../../components/order-row";
import { Banner, Button, Centered, Loading, Text } from "../../components/ui";
import { loadErrorText } from "../../error-text";
import { locale, t } from "../../services";
import { useSession } from "../../session";
import { useOrders } from "../../use-orders";

type Section = { key: string; title: string; data: FieldOrderSummary[] };

/**
 * "Moji nalozi" (FA-01): in progress and overdue first, then today, then the next 7 days.
 * Read from the phone's copy (FA-04); without a connection it says how old the copy is. Today's
 * orders come in the suggested visit order from the office, numbered, with the distance from the
 * previous stop (FA-02); "Mapa" shows them on a map, "Ruta dana" opens Google Maps through them.
 */
export default function OrdersScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { data, error, loading, refreshing, refresh } = useOrders();
  const { state } = useSession();
  const office = state.status === "signedIn" ? (state.me?.officeLocation ?? null) : null;

  const route = useMemo(
    () => (data ? todayRoute(data.orders, localDate(new Date()), office) : []),
    [data, office],
  );
  const stops = useMemo(
    () => new Map<string, TodayStop>(route.map((stop) => [stop.order.id, stop])),
    [route],
  );
  const routeUrl = useMemo(() => routeNavigationUrl(remainingStops(route)), [route]);

  const sections = useMemo<Section[]>(() => {
    if (!data) return [];
    const groups = groupFieldOrders(data.orders, localDate(new Date()));
    const byPosition = (a: FieldOrderSummary, b: FieldOrderSummary) =>
      (stops.get(a.id)?.position ?? Infinity) - (stops.get(b.id)?.position ?? Infinity);
    return [
      { key: "current", title: t.orders.current, data: groups.current },
      { key: "today", title: t.orders.today, data: [...groups.today].sort(byPosition) },
      ...groups.upcoming.map((day) => ({
        key: day.date,
        title: formatDay(day.date, locale),
        data: day.orders,
      })),
    ].filter((section) => section.data.length > 0);
  }, [data, stops]);

  if (loading) return <Loading />;
  if (!data?.syncedAt) {
    return (
      <Centered>
        <Banner tone={error?.retryable ? "warning" : "danger"}>{loadErrorText(error)}</Banner>
        <Button label={t.orders.retry} variant="secondary" onPress={refresh} busy={refreshing} />
      </Centered>
    );
  }

  return (
    <SectionList
      sections={sections}
      keyExtractor={(order) => order.id}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[theme.colors.brand]} />
      }
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[3], flexGrow: 1 }}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        error ? (
          <Banner tone={error.retryable ? "warning" : "danger"}>
            {staleText(error, data.syncedAt)}
          </Banner>
        ) : undefined
      }
      ListEmptyComponent={
        <Centered>
          <Text color="inkMuted" style={{ textAlign: "center" }}>
            {t.orders.empty}
          </Text>
        </Centered>
      }
      renderSectionHeader={({ section }) => (
        <View style={{ marginTop: theme.space[3], gap: theme.space[2] }}>
          <Text variant="label" color="inkMuted" accessibilityRole="header">
            {section.title}
          </Text>
          {section.key === "today" && route.length > 0 ? (
            <View style={{ flexDirection: "row", gap: theme.space[2] }}>
              <View style={{ flex: 1 }}>
                <Button
                  label={t.orders.map}
                  variant="secondary"
                  onPress={() => router.push("/map")}
                />
              </View>
              {routeUrl ? (
                <View style={{ flex: 1 }}>
                  <Button
                    label={t.orders.route}
                    variant="secondary"
                    onPress={() => void Linking.openURL(routeUrl)}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      )}
      renderItem={({ item, section }) => (
        <OrderRow order={item} showDate={section.key === "current"} stop={stops.get(item.id)} />
      )}
    />
  );
}

/** The copy is shown while the orders cannot be brought up to date. */
function staleText(error: Parameters<typeof problemOf>[0], syncedAt: string): string {
  const time = formatDisplayDateTime(syncedAt, PROPERTY_TIME_ZONE);
  const problem = problemOf(error);
  if (problem === "connection") return interpolate(t.orders.offlineCopy, { time });
  if (problem === "server") return interpolate(t.orders.serverCopy, { time });
  return loadErrorText(error);
}
