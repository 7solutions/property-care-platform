import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { signInWithPassword, verifyCode, type LoginError } from "../../lib/auth/login";
import { useTheme } from "../../lib/use-theme";
import { Banner, Button, Field, Text } from "../components/ui";
import { t, useServices } from "../services";
import { useSession } from "../session";

/**
 * Two steps (FA-xx, decided 2026-12-09): email and password, then the six-digit code from the
 * authenticator app set up on the web. Only technicians get past the second step.
 */
export default function LoginScreen() {
  const theme = useTheme();
  const { supabase, repository } = useServices();
  const { signedIn } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [error, setError] = useState<LoginError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submitPassword() {
    setBusy(true);
    setError(null);
    const result = await signInWithPassword(supabase.auth, email, password);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setPassword("");
    setFactorId(result.value.factorId);
  }

  async function submitCode() {
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const result = await verifyCode(supabase.auth, factorId, code, () => repository.me());
    setBusy(false);
    setCode("");
    if (result.ok) return signedIn(result.value);
    setError(result.error);
    // Refused after the code: the session is gone, start again from the password.
    if (result.error === "notTechnician" || result.error === "unknown") setFactorId(null);
  }

  async function back() {
    await supabase.auth.signOut({ scope: "local" });
    setFactorId(null);
    setCode("");
    setError(null);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.surface }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            padding: theme.space[6],
            gap: theme.space[5],
          }}
        >
          <View style={{ gap: theme.space[2] }}>
            <Text variant="label" color="brand">
              {t.app.title}
            </Text>
            <Text variant="headingLg" accessibilityRole="header">
              {factorId ? t.login.codeTitle : t.login.title}
            </Text>
            <Text color="inkSecondary">{factorId ? t.login.codeSubtitle : t.login.subtitle}</Text>
          </View>

          {error ? <Banner tone="danger">{t.login.errors[error]}</Banner> : null}

          {factorId ? (
            <View style={{ gap: theme.space[4] }}>
              <Field
                label={t.login.code}
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={7}
                autoFocus
                onSubmitEditing={() => void submitCode()}
              />
              <Button label={t.login.verify} onPress={() => void submitCode()} busy={busy} />
              <Button
                label={t.login.back}
                variant="secondary"
                onPress={() => void back()}
                disabled={busy}
              />
            </View>
          ) : (
            <View style={{ gap: theme.space[4] }}>
              <Field
                label={t.login.email}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="username"
              />
              <Field
                label={t.login.password}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="current-password"
                textContentType="password"
                onSubmitEditing={() => void submitPassword()}
              />
              <Button
                label={t.login.submit}
                onPress={() => void submitPassword()}
                busy={busy}
                disabled={!email.trim() || !password}
              />
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
