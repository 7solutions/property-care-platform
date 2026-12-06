import { StatusBar } from "expo-status-bar";
import { Text, View } from "react-native";
import { getMessages } from "./lib/i18n";
import { useTheme } from "./lib/use-theme";

const t = getMessages();

export default function App() {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: theme.space[2],
        padding: theme.space[5],
        backgroundColor: theme.colors.surface,
      }}
    >
      <Text style={[theme.text.headingMd, { color: theme.colors.ink }]}>{t.app.title}</Text>
      <Text style={[theme.text.body, { color: theme.colors.inkMuted }]}>{t.app.tagline}</Text>
      <StatusBar style="auto" />
    </View>
  );
}
