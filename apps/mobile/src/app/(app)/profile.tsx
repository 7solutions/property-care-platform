import type { Me, ProfileUpdateBody } from "@pcp/shared";
import Constants from "expo-constants";
import { Link } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, Switch, View } from "react-native";
import { interpolate } from "../../../lib/format";
import { locales, type Locale } from "../../../lib/i18n";
import type { SaveResult } from "../../../lib/profile/service";
import { useTheme } from "../../../lib/use-theme";
import { reasonText } from "../../../lib/visit/rejection";
import { Banner, Button, Card, Field, Section, Text } from "../../components/ui";
import { notificationPermission } from "../../notifications";
import { registerPush } from "../../push";
import { CallOfficeButton, useOfficePhone } from "../../office";
import { useSave } from "../../save";
import { currentLanguageChoice, markLanguageChangeFromProfile, t } from "../../services";
import { useSession } from "../../session";
import { useUnsent, useVisitService } from "../../visit";

type Notice = { tone: "info" | "warning" | "danger"; text: string } | null;

/** What a profile save tells the technician. */
function noticeOf(result: SaveResult): Notice {
  if (result.status === "saved") return { tone: "info", text: t.profile.saved };
  if (result.status === "queued") return { tone: "warning", text: t.profile.queued };
  return { tone: "danger", text: reasonText(result.reason, t) };
}

export default function ProfileScreen() {
  const theme = useTheme();
  const { state, signOut, setMe } = useSession();
  const [busy, setBusy] = useState(false);
  const me = state.status === "signedIn" ? state.me : null;
  const { service, profile } = useVisitService();
  const unsent = useUnsent();
  const waiting = unsent.pending + unsent.failed;
  const [sending, setSending] = useState(false);
  const officePhone = useOfficePhone();
  const runSave = useSave();

  const [fullName, setFullName] = useState(me?.fullName ?? "");
  const [phone, setPhone] = useState(me?.phone ?? "");
  const [savingDetails, setSavingDetails] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [allowed, setAllowed] = useState(true);

  useEffect(() => {
    void notificationPermission(false).then(setAllowed);
  }, []);

  /**
   * One profile change: shown at once (the language, the notification setting), sent now or
   * when the connection is back; a refusal puts the last known profile back.
   */
  async function apply(change: ProfileUpdateBody, local: Partial<Me>): Promise<boolean> {
    if (!me) return false;
    const result = await profile.save(change);
    if (result.status === "saved") setMe(result.me);
    else if (result.status === "queued") setMe({ ...me, ...local });
    else setMe(me);
    setNotice(noticeOf(result));
    return result.status !== "refused";
  }

  const detailsChanged =
    me !== null && (fullName.trim() !== me.fullName || phone.trim() !== (me.phone ?? ""));

  function saveDetails() {
    const name = fullName.trim();
    const number = phone.trim();
    setSavingDetails(true);
    void runSave(() =>
      apply(
        { fullName: name, phone: number === "" ? null : number },
        { fullName: name, phone: number === "" ? null : number },
      ),
    ).finally(() => setSavingDetails(false));
  }

  function chooseLanguage(choice: Locale | null) {
    if (choice === currentLanguageChoice()) return;
    markLanguageChangeFromProfile();
    void runSave(() => apply({ appLanguage: choice }, { appLanguage: choice }));
  }

  async function setNotifications(on: boolean) {
    const granted = on ? await notificationPermission(true) : allowed;
    setAllowed(granted);
    await apply({ pushEnabled: on }, { pushEnabled: on });
    // Turned on (permission just given): this phone may only now have a push token.
    if (on && granted && me) registerPush(me.id, true);
  }

  const languageChoice = currentLanguageChoice();
  const languageOptions: { choice: Locale | null; label: string }[] = [
    { choice: null, label: t.profile.languageDevice },
    ...locales.map((code) => ({ choice: code, label: t.profile.languageNames[code] })),
  ];

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[5] }}
    >
      {me ? (
        <Card>
          <Text variant="caption" color="inkMuted">
            {t.profile.signedInAs}
          </Text>
          <Text variant="headingSm">{me.fullName}</Text>
          {me.email ? <Text color="inkSecondary">{me.email}</Text> : null}
        </Card>
      ) : null}
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      {me ? (
        <Section title={t.profile.details}>
          <Field
            label={t.profile.fullName}
            value={fullName}
            onChangeText={setFullName}
            autoComplete="name"
            maxLength={100}
          />
          <Field
            label={t.profile.phone}
            value={phone}
            onChangeText={setPhone}
            placeholder={t.profile.phoneHint}
            keyboardType="phone-pad"
            autoComplete="tel"
            maxLength={30}
          />
          <Button
            label={t.profile.save}
            busy={savingDetails}
            disabled={!detailsChanged || fullName.trim() === ""}
            onPress={saveDetails}
          />
        </Section>
      ) : null}
      {me ? (
        <Section title={t.profile.language}>
          <View accessibilityRole="radiogroup" style={{ gap: theme.space[2] }}>
            {languageOptions.map(({ choice, label }) => {
              const selected = choice === languageChoice;
              return (
                <Pressable
                  key={choice ?? "device"}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => chooseLanguage(choice)}
                  style={({ pressed }) => ({
                    minHeight: theme.size.touchTarget,
                    justifyContent: "center",
                    paddingHorizontal: theme.space[3],
                    borderRadius: theme.radius.md,
                    borderWidth: 1,
                    borderColor: selected ? theme.colors.brand : theme.colors.lineStrong,
                    backgroundColor: theme.colors.surfaceRaised,
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <Text variant="bodyLg" color={selected ? "brand" : "ink"}>
                    {selected ? `✓ ${label}` : label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Section>
      ) : null}
      {me ? (
        <Section title={t.profile.notifications}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: theme.space[3],
              minHeight: theme.size.touchTarget,
            }}
          >
            <Text style={{ flex: 1 }}>{t.profile.notificationsHint}</Text>
            <Switch
              accessibilityLabel={t.profile.notifications}
              value={me.pushEnabled}
              onValueChange={(on) => void runSave(() => setNotifications(on))}
              trackColor={{ true: theme.colors.brand, false: theme.colors.lineStrong }}
              thumbColor={theme.colors.surfaceRaised}
            />
          </View>
          {me.pushEnabled && !allowed ? (
            <View style={{ gap: theme.space[2] }}>
              <Banner tone="warning">{t.profile.notificationsBlocked}</Banner>
              <Button
                label={t.profile.openSettings}
                variant="secondary"
                onPress={() => void Linking.openSettings()}
              />
            </View>
          ) : null}
        </Section>
      ) : null}
      <Link href="/password" asChild>
        <Pressable
          accessibilityRole="button"
          style={{ minHeight: theme.size.touchTarget, justifyContent: "center" }}
        >
          <Text variant="label" color="brand">
            {t.profile.password}
          </Text>
        </Pressable>
      </Link>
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
    </ScrollView>
  );
}
