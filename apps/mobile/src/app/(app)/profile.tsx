import Constants from "expo-constants";
import { useState } from "react";
import { View } from "react-native";
import { interpolate } from "../../../lib/format";
import { useTheme } from "../../../lib/use-theme";
import { Banner, Button, Card, Text } from "../../components/ui";
import { CallOfficeButton, useOfficePhone } from "../../office";
import { useSave } from "../../save";
import { t } from "../../services";
import { useSession } from "../../session";
import { useUnsent, useVisitService } from "../../visit";

export default function ProfileScreen() {
  const theme = useTheme();
  const { state, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const me = state.status === "signedIn" ? state.me : null;
  const { service } = useVisitService();
  const unsent = useUnsent();
  const waiting = unsent.pending + unsent.failed;
  const [sending, setSending] = useState(false);
  const officePhone = useOfficePhone();
  const runSave = useSave();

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
      {waiting > 0 ? (
        <View style={{ gap: theme.space[2] }}>
          <Banner tone="warning">{interpolate(t.profile.unsent, { count: waiting })}</Banner>
          <Button
            label={t.profile.sendNow}
            busy={sending}
            onPress={() => {
              setSending(true);
              void runSave(() => service.retry()).finally(() => setSending(false));
            }}
          />
        </View>
      ) : null}
      <CallOfficeButton phone={officePhone} />
      {/* Unsent visit data blocks sign-out, so it is never left behind unnoticed. */}
      <Button
        label={t.profile.signOut}
        variant="secondary"
        disabled={waiting > 0}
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
