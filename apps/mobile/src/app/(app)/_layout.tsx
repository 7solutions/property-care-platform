import { Link, Stack, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { Pressable } from "react-native";
import { interpolate } from "../../../lib/format";
import { useTheme } from "../../../lib/use-theme";
import { Loading, Text } from "../../components/ui";
import { t, takeLanguageChangeFromProfile, useLanguage } from "../../services";
import { useSession } from "../../session";
import { VisitProvider } from "../../visit";

export default function AppLayout() {
  const theme = useTheme();
  const router = useRouter();
  const { state } = useSession();
  const name = state.status === "signedIn" ? (state.me?.fullName ?? null) : null;
  // The screens read their texts while rendering, so a new language remounts them (the visit
  // service above stays). A change picked on the profile opens the profile again.
  const language = useLanguage();
  const shownLanguage = useRef(language);
  useEffect(() => {
    if (shownLanguage.current === language) return;
    shownLanguage.current = language;
    if (!takeLanguageChangeFromProfile()) return;
    const frame = requestAnimationFrame(() => router.push("/profile"));
    return () => cancelAnimationFrame(frame);
  }, [language, router]);

  return (
    <VisitProvider fallback={<Loading />}>
      <Stack
        key={language}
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
            title: name ? interpolate(t.profile.myOrders, { name }) : t.orders.title,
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
        <Stack.Screen name="password" options={{ title: t.password.title }} />
      </Stack>
    </VisitProvider>
  );
}
