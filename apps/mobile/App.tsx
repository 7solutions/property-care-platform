import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";
import { getMessages } from "./lib/i18n";

const t = getMessages();

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t.app.title}</Text>
      <Text>{t.app.tagline}</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 24,
  },
  title: {
    fontSize: 22,
    fontWeight: "600",
  },
});
