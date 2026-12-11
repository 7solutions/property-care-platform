import { groupFieldOrders, localDate, type FieldOrderSummary } from "@pcp/shared";
import { Link } from "expo-router";
import { useCallback, useMemo } from "react";
import { Pressable, RefreshControl, SectionList, View } from "react-native";
import { formatDay, formatShortDate, formatWindow, isOverdue } from "../../../lib/format";
import { useTheme } from "../../../lib/use-theme";
import { Badge, Banner, Button, Card, Centered, Loading, Text } from "../../components/ui";
import { locale, t, useServices } from "../../services";
import { useLoad } from "../../use-load";

type Section = { key: string; title: string; data: FieldOrderSummary[] };

/** "Moji nalozi" (FA-01): in progress and overdue first, then today, then the next 7 days. */
export default function OrdersScreen() {
  const theme = useTheme();
  const { repository } = useServices();
  const load = useCallback(() => repository.listOrders(), [repository]);
  const { data, error, loading, refreshing, refresh } = useLoad(load);

  const sections = useMemo<Section[]>(() => {
    if (!data) return [];
    const groups = groupFieldOrders(data, localDate(new Date()));
    return [
      { key: "current", title: t.orders.current, data: groups.current },
      { key: "today", title: t.orders.today, data: groups.today },
      ...groups.upcoming.map((day) => ({
        key: day.date,
        title: formatDay(day.date, locale),
        data: day.orders,
      })),
    ].filter((section) => section.data.length > 0);
  }, [data]);

  if (loading) return <Loading />;
  if (!data) {
    return (
      <Centered>
        <Banner tone={error?.retryable ? "warning" : "danger"}>
          {error?.retryable ? t.orders.offline : t.orders.loadError}
        </Banner>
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
            {error.retryable ? t.orders.offline : t.orders.loadError}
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
        <Text
          variant="label"
          color="inkMuted"
          accessibilityRole="header"
          style={{ marginTop: theme.space[3] }}
        >
          {section.title}
        </Text>
      )}
      renderItem={({ item, section }) => (
        <OrderRow order={item} showDate={section.key === "current"} />
      )}
    />
  );
}

function OrderRow({ order, showDate }: { order: FieldOrderSummary; showDate: boolean }) {
  const theme = useTheme();
  const window = formatWindow(order.windowFrom, order.windowTo);
  const when = window
    ? showDate && order.windowFrom
      ? `${formatShortDate(order.windowFrom, locale)} · ${window}`
      : window
    : t.orders.noWindow;
  const overdue = isOverdue(order, new Date());
  return (
    <Link href={{ pathname: "/orders/[id]", params: { id: order.id } }} asChild>
      <Pressable accessibilityRole="button">
        {({ pressed }) => (
          <Card style={{ opacity: pressed ? 0.85 : 1 }}>
            <View
              style={{ flexDirection: "row", justifyContent: "space-between", gap: theme.space[2] }}
            >
              <Text variant="label" color="inkSecondary">
                {when}
              </Text>
              <Text variant="caption" color="inkMuted">
                {t.workOrder.type[order.type]}
              </Text>
            </View>
            <Text variant="headingSm">{order.property.name}</Text>
            <Text variant="bodySm" color="inkSecondary">
              {order.property.street}, {order.property.city}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
              {order.status === "in_progress" ? (
                <Badge label={t.workOrder.status.in_progress} tone="brand" />
              ) : null}
              {order.status === "completed" ? <Badge label={t.workOrder.status.completed} /> : null}
              {overdue ? <Badge label={t.orders.overdue} tone="warning" /> : null}
              {order.priority === "urgent" || order.priority === "high" ? (
                <Badge
                  label={t.workOrder.priority[order.priority]}
                  tone={order.priority === "urgent" ? "danger" : "warning"}
                />
              ) : null}
            </View>
          </Card>
        )}
      </Pressable>
    </Link>
  );
}
