import { useState } from "react";
import { ScrollView } from "react-native";
import { useTheme } from "../../../lib/use-theme";
import { reasonText } from "../../../lib/visit/rejection";
import { Banner, Button, Field, Text } from "../../components/ui";
import { useSave } from "../../save";
import { t } from "../../services";
import { useVisitService } from "../../visit";

type Notice = { tone: "info" | "warning" | "danger"; text: string } | null;

/** Same limits as passwordChangeBodySchema in @pcp/shared; the server checks them again. */
const minLength = 12;
const maxLength = 72;

/** Why the new password cannot be sent yet (null: it can). */
function problemOf(next: string, repeat: string): string | null {
  if (next.length < minLength) return t.password.tooShort;
  if (next.length > maxLength) return t.password.tooLong;
  if (next !== repeat) return t.password.mismatch;
  return null;
}

export default function PasswordScreen() {
  const theme = useTheme();
  const { profile } = useVisitService();
  const runSave = useSave();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [tried, setTried] = useState(false);

  const problem = problemOf(next, repeat);

  function submit() {
    setTried(true);
    if (problem || current === "") return;
    setBusy(true);
    setNotice(null);
    void runSave(async () => {
      const result = await profile.changePassword(current, next);
      if (result.status === "changed") {
        setCurrent("");
        setNext("");
        setRepeat("");
        setTried(false);
        setNotice({ tone: "info", text: t.password.changed });
      } else if (result.status === "offline") {
        setNotice({ tone: "warning", text: t.password.offline });
      } else {
        setNotice({ tone: "danger", text: reasonText(result.reason, t) });
      }
    }).finally(() => setBusy(false));
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: theme.space[4], gap: theme.space[4] }}
    >
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <Field
        label={t.password.current}
        value={current}
        onChangeText={setCurrent}
        secureTextEntry
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Field
        label={t.password.next}
        value={next}
        onChangeText={setNext}
        secureTextEntry
        autoComplete="new-password"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={maxLength}
      />
      <Field
        label={t.password.repeat}
        value={repeat}
        onChangeText={setRepeat}
        secureTextEntry
        autoComplete="new-password"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={maxLength}
      />
      <Text variant="caption" color="inkMuted">
        {t.password.rules}
      </Text>
      {tried && problem ? <Banner tone="danger">{problem}</Banner> : null}
      <Button
        label={t.password.submit}
        busy={busy}
        disabled={current === "" || next === "" || repeat === ""}
        onPress={submit}
      />
    </ScrollView>
  );
}
