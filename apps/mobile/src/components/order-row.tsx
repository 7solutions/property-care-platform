import type { FieldOrderSummary } from "@pcp/shared";
import { Link } from "expo-router";
import { Pressable, View } from "react-native";
import { formatShortDate, formatWindow, interpolate, isOverdue } from "../../lib/format";
import { formatDistance, type TodayStop } from "../../lib/map/route";
import { useTheme } from "../../lib/use-theme";
import { locale, t } from "../services";
import { Badge, Card, Text } from "./ui";

/**
 * One order in "Moji nalozi" and in the map screen's list. Today's orders carry their place in the
 * suggested visit order (FA-02): the number, and how far it is from the previous stop.
 */
export function OrderRow({
  order,
  showDate,
  stop,
}: {
  order: FieldOrderSummary;
  showDate: boolean;
  stop?: TodayStop;
}) {
  const theme = useTheme();
  const window = formatWindow(order.windowFrom, order.windowTo);
  const when = window
    ? showDate && order.windowFrom
      ? `${formatShortDate(order.windowFrom, locale)} · ${window}`
      : window
    : t.orders.noWindow;
  const overdue = isOverdue(order, new Date());
  const hasPlace = order.property.latitude !== null && order.property.longitude !== null;
  const distance =
    stop && stop.distanceKm !== null
      ? interpolate(stop.position === 1 ? t.orders.fromOffice : t.orders.fromPrevious, {
          distance: formatDistance(stop.distanceKm, locale),
        })
      : null;
  return (
    <Link href={{ pathname: "/orders/[id]", params: { id: order.id } }} asChild>
      <Pressable accessibilityRole="button">
        {({ pressed }) => (
          <Card style={{ opacity: pressed ? 0.85 : 1 }}>
            <View style={{ flexDirection: "row", gap: theme.space[3] }}>
              {stop ? <StopNumber position={stop.position} /> : null}
              <View style={{ flex: 1, gap: theme.space[1] }}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    gap: theme.space[2],
                  }}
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
                {distance ? (
                  <Text variant="caption" color="inkMuted">
                    {distance}
                  </Text>
                ) : null}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space[2] }}>
                  {order.status === "in_progress" ? (
                    <Badge label={t.workOrder.status.in_progress} tone="brand" />
                  ) : null}
                  {order.status === "completed" ? (
                    <Badge label={t.workOrder.status.completed} />
                  ) : null}
                  {overdue ? <Badge label={t.orders.overdue} tone="warning" /> : null}
                  {order.priority === "urgent" || order.priority === "high" ? (
                    <Badge
                      label={t.workOrder.priority[order.priority]}
                      tone={order.priority === "urgent" ? "danger" : "warning"}
                    />
                  ) : null}
                  {stop && !hasPlace ? <Badge label={t.orders.noLocation} /> : null}
                </View>
              </View>
            </View>
          </Card>
        )}
      </Pressable>
    </Link>
  );
}

/** The number of a stop, as on the map's marker. */
function StopNumber({ position }: { position: number }) {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel={interpolate(t.orders.stop, { number: position })}
      style={{
        width: theme.space[8],
        height: theme.space[8],
        borderRadius: theme.radius.pill,
        backgroundColor: theme.colors.brand,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text variant="label" color="onBrand">
        {position}
      </Text>
    </View>
  );
}
