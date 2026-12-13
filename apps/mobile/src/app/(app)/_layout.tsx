import { Link, Stack } from "expo-router";
import { Pressable } from "react-native";
import { useTheme } from "../../../lib/use-theme";
import { Text } from "../../components/ui";
import { t } from "../../services";

export default function AppLayout() {
  const theme = useTheme();
  return (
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
      <Stack.Screen name="orders/[id]" options={{ title: t.order.title }} />
      <Stack.Screen name="profile" options={{ title: t.profile.title }} />
    </Stack>
  );
}
