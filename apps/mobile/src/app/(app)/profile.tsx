import Constants from "expo-constants";
import { useState } from "react";
import { View } from "react-native";
import { interpolate } from "../../../lib/format";
import { useTheme } from "../../../lib/use-theme";
import { Button, Card, Text } from "../../components/ui";
import { t } from "../../services";
import { useSession } from "../../session";

export default function ProfileScreen() {
  const theme = useTheme();
  const { state, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const me = state.status === "signedIn" ? state.me : null;

  return (
    <View style={{ flex: 1, padding: theme.space[4], gap: theme.space[5] }}>
      {me ? (
        <Card>
          <Text variant="caption" color="inkMuted">
            {t.profile.signedInAs}
          </Text>
          <Text variant="headingSm">{me.fullName}</Text>
          {me.email ? <Text color="inkSecondary">{me.email}</Text> : null}
        </Card>
      ) : null}
      <Button
        label={t.profile.signOut}
        variant="secondary"
        busy={busy}
        onPress={() => {
          setBusy(true);
          void signOut();
        }}
      />
      <Text variant="caption" color="inkMuted" style={{ textAlign: "center" }}>
        {interpolate(t.profile.version, { version: Constants.expoConfig?.version ?? "?" })}
      </Text>
    </View>
  );
}
