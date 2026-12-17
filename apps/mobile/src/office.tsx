import { useEffect, useState } from "react";
import { Alert, Linking } from "react-native";
import { telUrl } from "../lib/format";
import { Button } from "./components/ui";
import { quietly } from "./save";
import { t } from "./services";
import { useSyncTick } from "./use-visit-order";
import { useVisitService } from "./visit";

/**
 * The office phone from the saved profile (a tenant setting in the portal, field app PR 4), read
 * again after every sync; available without a connection. Null when none is set.
 */
export function useOfficePhone(): string | null {
  const { repository } = useVisitService();
  const tick = useSyncTick();
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    quietly(repository.officePhone(), (value) => {
      if (active) setPhone(value);
    });
    return () => {
      active = false;
    };
  }, [repository, tick]);
  return phone;
}

/** Opens the dialer with the office number, or says that none is set. */
export function callOffice(phone: string | null): boolean {
  const url = telUrl(phone);
  if (!url) {
    Alert.alert(t.office.call, t.office.noPhone);
    return false;
  }
  void Linking.openURL(url);
  return true;
}

/** "Pozovi kancelariju". onCall runs only when the dialer opens (e.g. to record the call). */
export function CallOfficeButton({
  phone,
  onCall,
  variant = "secondary",
}: {
  phone: string | null;
  onCall?: () => void;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <Button
      label={t.office.call}
      variant={variant}
      onPress={() => {
        if (callOffice(phone)) onCall?.();
      }}
    />
  );
}

/**
 * The prompt when the technician marks a finding "Hitno" (FA-32): the portal alert is not enough
 * at night or at weekends, so the app asks for a call at once. onCall records the call.
 */
export function promptUrgentCall(phone: string | null, onCall: () => void) {
  const url = telUrl(phone);
  Alert.alert(
    t.office.urgentTitle,
    url ? t.office.urgentMessage : `${t.office.urgentMessage}\n\n${t.office.noPhone}`,
    url
      ? [
          { text: t.office.later, style: "cancel" },
          {
            text: t.office.call,
            onPress: () => {
              onCall();
              void Linking.openURL(url);
            },
          },
        ]
      : [{ text: t.office.later, style: "cancel" }],
  );
}
