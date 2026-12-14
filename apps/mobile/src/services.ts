import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Constants from "expo-constants";
import { getLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";
import { createApiClient, type ApiClient } from "../lib/api/client";
import { apiHostWarning, describeApiFailure } from "../lib/api/diagnostics";
import { createChunkedStorage } from "../lib/auth/secure-storage";
import { readConfig } from "../lib/config";
import { createOnlineRepository, type FieldRepository } from "../lib/data/work-orders";
import { getMessages, localeFromLanguage } from "../lib/i18n";

/** The UI language, from the device language when the app starts. */
export const locale = localeFromLanguage(getLocales()[0]?.languageCode);
export const t = getMessages(locale);

/** `api` is for the visit queue only (src/visit.tsx); screens read through `repository`. */
export type Services = { supabase: SupabaseClient; repository: FieldRepository; api: ApiClient };

function createServices(): Services {
  // EXPO_PUBLIC_* must be read literally: Expo inlines them into the bundle at build time.
  const config = readConfig({
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
  });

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
  // real error, and a wrong API address (an old LAN IP, localhost) is flagged at start.
  if (__DEV__) {
    const warning = apiHostWarning(config.apiUrl, Constants.expoConfig?.hostUri);
    if (warning) console.warn(warning);
    else console.info(`[api] ${config.apiUrl}`);
  }
  const api = createApiClient({
    baseUrl: config.apiUrl,
    getAccessToken: async () =>
      (await supabase.auth.getSession()).data.session?.access_token ?? null,
    onError: __DEV__ ? (failure) => console.warn(describeApiFailure(failure)) : undefined,
  });

  return { supabase, repository: createOnlineRepository(api), api };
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
