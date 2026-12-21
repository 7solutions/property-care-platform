import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Constants from "expo-constants";
import { getLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { createApiClient, type ApiClient } from "../lib/api/client";
import { apiHostWarning, describeApiFailure } from "../lib/api/diagnostics";
import { createChunkedStorage } from "../lib/auth/secure-storage";
import { readConfig } from "../lib/config";
import { createOnlineRepository, type FieldRepository } from "../lib/data/work-orders";
import { getMessages, locales, resolveLocale, type Locale, type Messages } from "../lib/i18n";

// The UI language (decided 2026-12-17): the user's own choice from the profile, kept on the
// phone too so the app starts in it offline, else the phone's language. Screens read `t` and
// `locale` while rendering; a change replaces the texts in place and remounts the screens
// (src/app/_layout.tsx, useLanguage).
const deviceLanguage = () => getLocales()[0]?.languageCode ?? null;
const languageKey = "app-language";

function storedChoice(): Locale | null {
  try {
    const value = SecureStore.getItem(languageKey);
    return value && (locales as readonly string[]).includes(value) ? (value as Locale) : null;
  } catch {
    return null;
  }
}

let languageChoice: Locale | null = storedChoice();
/** The language in use. Read it while rendering (it changes with the profile). */
export let locale: Locale = resolveLocale(languageChoice, deviceLanguage());
/** The texts in use: a copy whose sections are swapped when the language changes. */
export const t: Messages = { ...getMessages(locale) };

const languageListeners = new Set<() => void>();

/** The user's choice (null: the phone's language). Applied at once and kept on the phone. */
export function setLanguageChoice(choice: Locale | null): void {
  if (choice !== languageChoice) {
    languageChoice = choice;
    const store = choice
      ? SecureStore.setItemAsync(languageKey, choice)
      : SecureStore.deleteItemAsync(languageKey);
    void store.catch(() => undefined);
  }
  const next = resolveLocale(choice, deviceLanguage());
  if (next === locale) return;
  locale = next;
  Object.assign(t, getMessages(next));
  for (const listener of languageListeners) listener();
}

export function currentLanguageChoice(): Locale | null {
  return languageChoice;
}

/** Re-renders with the language in use (the root remounts the screens on a change). */
export function useLanguage(): Locale {
  return useSyncExternalStore(subscribeLanguage, currentLocale);
}

function subscribeLanguage(listener: () => void): () => void {
  languageListeners.add(listener);
  return () => {
    languageListeners.delete(listener);
  };
}

function currentLocale(): Locale {
  return locale;
}

/** `api` is for the visit queue only (src/visit.tsx); screens read through `repository`. */
export type Services = {
  supabase: SupabaseClient;
  repository: FieldRepository;
  api: ApiClient;
  /** The portal's address (the push device removal goes there without a session). */
  apiUrl: string;
  /** The map's style URL (OpenFreeMap's Liberty unless EXPO_PUBLIC_MAP_STYLE_URL says otherwise). */
  mapStyleUrl: string;
};

function createServices(): Services {
  // EXPO_PUBLIC_* must be read literally: Expo inlines them into the bundle at build time.
  // In development without EXPO_PUBLIC_API_URL, the API is the portal on Metro's computer.
  const config = readConfig(
    {
      EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
      EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
      EXPO_PUBLIC_MAP_STYLE_URL: process.env.EXPO_PUBLIC_MAP_STYLE_URL,
    },
    { dev: __DEV__, hostUri: Constants.expoConfig?.hostUri },
  );

  // The session (refresh token included) lives in the keychain/keystore, nowhere else.
  const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      storage: createChunkedStorage(SecureStore),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  // Refresh tokens only while the app is in the foreground (Supabase's React Native advice).
  AppState.addEventListener("change", (state) => {
    if (state === "active") void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });

  // Development only: every failed request goes to the Metro terminal with its URL and the
  // real error, and a wrong EXPO_PUBLIC_API_URL (an old LAN IP, localhost) is flagged at start.
  if (__DEV__) {
    const warning =
      config.apiUrlSource === "env"
        ? apiHostWarning(config.apiUrl, Constants.expoConfig?.hostUri)
        : null;
    if (warning) console.warn(warning);
    else
      console.info(
        `[api] ${config.apiUrl}${config.apiUrlSource === "metro" ? " (Metro's address)" : ""}`,
      );
  }
  const api = createApiClient({
    baseUrl: config.apiUrl,
    getAccessToken: async () =>
      (await supabase.auth.getSession()).data.session?.access_token ?? null,
    onError: __DEV__ ? (failure) => console.warn(describeApiFailure(failure)) : undefined,
  });

  return {
    supabase,
    repository: createOnlineRepository(api),
    api,
    apiUrl: config.apiUrl,
    mapStyleUrl: config.mapStyleUrl,
  };
}

let services: { ok: true; value: Services } | { ok: false; error: string } | undefined;

/** The app's single Supabase client and repository, or why they could not be set up. */
export function getServices() {
  if (!services) {
    try {
      services = { ok: true, value: createServices() };
    } catch (error) {
      services = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return services;
}

/** For screens rendered only after the root layout checked getServices(). */
export function useServices(): Services {
  const current = getServices();
  if (!current.ok) throw new Error(current.error);
  return current.value;
}

// A language picked on the profile screen remounts the screens (src/app/(app)/_layout.tsx);
// the app then opens the profile again instead of leaving the technician on the order list.
// A change that arrives from the server (another phone) does not.
let profileLanguageChangeAt = 0;

export function markLanguageChangeFromProfile(): void {
  profileLanguageChangeAt = Date.now();
}

/** True once, within a few seconds of markLanguageChangeFromProfile. */
export function takeLanguageChangeFromProfile(): boolean {
  const recent = Date.now() - profileLanguageChangeAt < 5_000;
  profileLanguageChangeAt = 0;
  return recent;
}
