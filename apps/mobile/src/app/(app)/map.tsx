import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  TransformRequestManager,
  UserLocation,
  type InitialViewState,
} from "@maplibre/maplibre-react-native";
import { localDate } from "@pcp/shared";
import * as Location from "expo-location";
import { useNetworkState } from "expo-network";
import { Stack, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import {
  mapMode,
  mapStyleUrl,
  mapTilerRequestMatch,
  mapTilerUserAgent,
  routeBounds,
  routeFeatures,
  todayRoute,
  type MapMode,
} from "../../../lib/map/route";
import { useTheme } from "../../../lib/use-theme";
import { OrderRow } from "../../components/order-row";
import { Banner, Button, Centered, Loading, Text } from "../../components/ui";
import { t, useServices } from "../../services";
import { useSession } from "../../session";
import { useOrders } from "../../use-orders";

// The day on a map (FA-02, decided 2026-12-21): today's orders as numbered markers in the
// suggested order, the office, and the technician's own position; a tapped marker opens its
// order. MapLibre with MapTiler's Streets style (OpenStreetMap data); the attribution is always
// visible. Without a key, a connection or a style that loads, the same day is shown as the
// ordered list, never an empty screen. Tiles are cached only by MapLibre on this phone.

// MapTiler's key is restricted to this User-Agent (docs/runbook.md, "Map (MapTiler)").
TransformRequestManager.addHeader({
  id: "maptiler-user-agent",
  match: mapTilerRequestMatch,
  name: "User-Agent",
  value: mapTilerUserAgent,
});

const copyrightLinks = [
  { label: "© MapTiler", url: "https://www.maptiler.com/copyright/" },
  { label: "© OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright" },
] as const;

/** Below this span (degrees) the bounds are one place: centre on it instead of fitting. */
const onePlaceSpan = 0.005;

export default function MapScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { mapTilerKey } = useServices();
  const { data, loading } = useOrders();
  const { state } = useSession();
  const office = state.status === "signedIn" ? (state.me?.officeLocation ?? null) : null;
  const network = useNetworkState();
  const online =
    network.isConnected === false || network.isInternetReachable === false
      ? false
      : network.isConnected === true
        ? true
        : null;
  const [failed, setFailed] = useState(false);
  const [showMe, setShowMe] = useState(false);

  const route = useMemo(
    () => (data ? todayRoute(data.orders, localDate(new Date()), office) : []),
    [data, office],
  );
  const features = useMemo(() => routeFeatures(route, office), [route, office]);
  const bounds = useMemo(() => routeBounds(route, office), [route, office]);

  // The technician's own position: the permission the visit start already asks for.
  useEffect(() => {
    let active = true;
    void Location.getForegroundPermissionsAsync()
      .then((current) =>
        current.granted || !current.canAskAgain
          ? current
          : Location.requestForegroundPermissionsAsync(),
      )
      .then((permission) => {
        if (active) setShowMe(permission.granted);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (loading) return <Loading />;

  const mode = mapMode({ key: mapTilerKey, online, failed });
  // Why the ordered list is shown instead of the map; null: the map.
  const listReason: Exclude<MapMode, "map"> | "noPlaces" | null =
    mode !== "map" ? mode : bounds ? null : "noPlaces";

  if (listReason || !mapTilerKey || !bounds) {
    const reason = listReason ?? "noKey";
    return (
      <>
        <Stack.Screen options={{ title: t.map.title }} />
        <ScrollView contentContainerStyle={{ padding: theme.space[4], gap: theme.space[3] }}>
          {route.length === 0 ? (
            <Centered>
              <Text color="inkMuted" style={{ textAlign: "center" }}>
                {t.map.empty}
              </Text>
            </Centered>
          ) : (
            <>
              <Banner tone={reason === "noPlaces" ? "info" : "warning"}>{t.map[reason]}</Banner>
              {reason === "failed" ? (
                <Button label={t.map.retry} variant="secondary" onPress={() => setFailed(false)} />
              ) : null}
              {route.map((stop) => (
                <OrderRow key={stop.order.id} order={stop.order} showDate={false} stop={stop} />
              ))}
            </>
          )}
        </ScrollView>
      </>
    );
  }

  const [west, south, east, north] = bounds;
  const padding = {
    top: theme.space[12],
    bottom: theme.space[12],
    left: theme.space[8],
    right: theme.space[8],
  };
  const initialViewState: InitialViewState =
    east - west < onePlaceSpan && north - south < onePlaceSpan
      ? { center: [(west + east) / 2, (south + north) / 2], zoom: 14 }
      : { bounds, padding };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: t.map.title }} />
      <Map
        style={{ flex: 1 }}
        mapStyle={mapStyleUrl(mapTilerKey)}
        attribution={false}
        logo={false}
        touchPitch={false}
        onDidFailLoadingMap={() => setFailed(true)}
      >
        <Camera initialViewState={initialViewState} />
        {showMe ? <UserLocation /> : null}
        <GeoJSONSource
          id="today"
          data={features}
          onPress={(event) => {
            const orderId = event.nativeEvent.features.find(
              (feature) => typeof feature.properties?.orderId === "string",
            )?.properties?.orderId as string | undefined;
            if (orderId) router.push({ pathname: "/orders/[id]", params: { id: orderId } });
          }}
        >
          <Layer
            id="today-office"
            type="circle"
            filter={["==", ["get", "kind"], "office"]}
            paint={{
              "circle-radius": theme.space[2],
              "circle-color": theme.colors.ink,
              "circle-stroke-width": theme.space[1] / 2,
              "circle-stroke-color": theme.colors.surfaceRaised,
            }}
          />
          <Layer
            id="today-orders"
            type="circle"
            filter={["==", ["get", "kind"], "order"]}
            paint={{
              "circle-radius": theme.space[3],
              "circle-color": ["case", ["get", "done"], theme.colors.inkMuted, theme.colors.brand],
              "circle-stroke-width": theme.space[1] / 2,
              "circle-stroke-color": theme.colors.surfaceRaised,
            }}
          />
          <Layer
            id="today-numbers"
            type="symbol"
            filter={["==", ["get", "kind"], "order"]}
            layout={{
              "text-field": ["get", "label"],
              "text-size": theme.space[3],
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            }}
            paint={{ "text-color": theme.colors.onBrand }}
          />
        </GeoJSONSource>
      </Map>
      <Attribution />
    </View>
  );
}

/** MapTiler's terms: "© MapTiler © OpenStreetMap contributors", visible, with links. */
function Attribution() {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel={t.map.attributionLabel}
      style={{
        position: "absolute",
        right: 0,
        bottom: 0,
        flexDirection: "row",
        gap: theme.space[2],
        paddingHorizontal: theme.space[2],
        paddingVertical: theme.space[1],
        backgroundColor: theme.colors.surfaceRaised,
        borderTopLeftRadius: theme.radius.sm,
      }}
    >
      {copyrightLinks.map((link) => (
        <Pressable
          key={link.url}
          accessibilityRole="link"
          hitSlop={theme.space[2]}
          onPress={() => void Linking.openURL(link.url)}
        >
          <Text variant="caption" color="inkSecondary">
            {link.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
