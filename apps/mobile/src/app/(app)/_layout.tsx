import { Link, Stack } from "expo-router";
import { Pressable } from "react-native";
import { useTheme } from "../../../lib/use-theme";
import { Loading, Text } from "../../components/ui";
import { t } from "../../services";
import { VisitProvider } from "../../visit";

export default function AppLayout() {
  const theme = useTheme();
  return (
    <VisitProvider fallback={<Loading />}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.surfaceRaised },
          headerTintColor: theme.colors.brand,
          headerTitleStyle: { ...theme.text.headingSm, color: theme.colors.ink },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: theme.colors.surface },
        }}
      >
        <Stack.Screen
          name="index"
          options={{
            title: t.orders.title,
            headerRight: () => (
              <Link href="/profile" asChild>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={theme.space[3]}
                  style={{ minHeight: theme.size.touchTarget, justifyContent: "center" }}
                >
                  <Text variant="label" color="brand">
                    {t.profile.title}
                  </Text>
                </Pressable>
              </Link>
            ),
          }}
        />
        <Stack.Screen name="orders/[id]/index" options={{ title: t.order.title }} />
        <Stack.Screen name="orders/[id]/visit" options={{ title: t.visit.title }} />
        <Stack.Screen name="orders/[id]/meters" options={{ title: t.visit.meters }} />
        <Stack.Screen name="orders/[id]/finish" options={{ title: t.visit.finishTitle }} />
        <Stack.Screen name="profile" options={{ title: t.profile.title }} />
      </Stack>
    </VisitProvider>
  );
}
