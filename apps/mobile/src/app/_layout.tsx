import "../background";
// One import per weight, so only the four files the type tokens use go into the app.
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_700Bold } from "@expo-google-fonts/inter/700Bold";
import { Inter_800ExtraBold } from "@expo-google-fonts/inter/800ExtraBold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { interpolate } from "../../lib/format";
import { interFonts } from "../../lib/theme";
import { useTheme } from "../../lib/use-theme";
import { Centered, Text } from "../components/ui";
import { getServices, t } from "../services";
import { SessionProvider, useSession } from "../session";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    [interFonts[400]]: Inter_400Regular,
    [interFonts[600]]: Inter_600SemiBold,
    [interFonts[700]]: Inter_700Bold,
    [interFonts[800]]: Inter_800ExtraBold,
  });
  const services = getServices();
  const fontsReady = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (fontsReady && !services.ok) void SplashScreen.hideAsync();
  }, [fontsReady, services.ok]);

  if (!fontsReady) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {services.ok ? (
        <SessionProvider>
          <Navigation />
        </SessionProvider>
      ) : (
        <Centered>
          <Text variant="headingMd">{t.app.title}</Text>
          <Text color="danger">{interpolate(t.app.configError, { details: services.error })}</Text>
        </Centered>
      )}
    </SafeAreaProvider>
  );
}

/** Signed-in technicians see the app, everyone else the login (Expo Router protected routes). */
function Navigation() {
  const { state } = useSession();
  const theme = useTheme();

  useEffect(() => {
    if (state.status !== "loading") void SplashScreen.hideAsync();
  }, [state.status]);

  if (state.status === "loading") return null;
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colors.surface },
      }}
    >
      <Stack.Protected guard={state.status === "signedIn"}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={state.status === "signedOut"}>
        <Stack.Screen name="login" />
      </Stack.Protected>
    </Stack>
  );
}
