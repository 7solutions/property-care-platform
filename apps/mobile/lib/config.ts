import { defaultMapStyleUrl } from "@pcp/shared";
import { DEV_PORTAL_PORT, isPrivateIpv4, metroHost } from "./api/lan";

export type AppConfig = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** The portal's origin; the API lives under /api/v1. */
  apiUrl: string;
  /** Where apiUrl came from: EXPO_PUBLIC_API_URL, or (development only) Metro's host. */
  apiUrlSource: "env" | "metro";
  /** The map's style (MapLibre style JSON): EXPO_PUBLIC_MAP_STYLE_URL, or OpenFreeMap's Liberty. */
  mapStyleUrl: string;
};

type PublicEnv = Partial<
  Record<
    | "EXPO_PUBLIC_SUPABASE_URL"
    | "EXPO_PUBLIC_SUPABASE_ANON_KEY"
    | "EXPO_PUBLIC_API_URL"
    | "EXPO_PUBLIC_MAP_STYLE_URL",
    string
  >
>;

/** How the app was started: `dev` is __DEV__, `hostUri` Metro's host:port (expo-constants). */
export type Runtime = { dev: boolean; hostUri?: string };

const isHttpUrl = (value: string) => /^https?:\/\/[^/]/.test(value);

/**
 * Development only, when EXPO_PUBLIC_API_URL is not set: the portal on the computer the app was
 * loaded from, http://<Metro's LAN address>:3000. Only for a private LAN address (a tunnel such
 * as *.exp.direct serves the bundle, not the portal), never in a release build.
 */
function apiUrlFromMetro(runtime: Runtime): string | null {
  if (!runtime.dev) return null;
  const host = metroHost(runtime.hostUri);
  return isPrivateIpv4(host) ? `http://${host}:${DEV_PORTAL_PORT}` : null;
}

/**
 * The app's settings from EXPO_PUBLIC_* variables (apps/mobile/.env.local). These end up in the
 * app bundle, so only public values belong here: the Supabase URL, the anon key, the API URL.
 * A release build needs EXPO_PUBLIC_API_URL; a development one falls back to Metro's host.
 */
export function readConfig(env: PublicEnv, runtime: Runtime = { dev: false }): AppConfig {
  const explicitApiUrl = env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, "") ?? "";
  const derivedApiUrl = explicitApiUrl ? null : apiUrlFromMetro(runtime);
  const missing: string[] = (
    ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_ANON_KEY"] as const
  ).filter((name) => !env[name]?.trim());
  if (!explicitApiUrl && !derivedApiUrl) missing.push("EXPO_PUBLIC_API_URL");
  if (missing.length) {
    const hint =
      runtime.dev && !explicitApiUrl && !derivedApiUrl
        ? "; in development it is taken from Metro's address only on a private LAN, not through a tunnel"
        : "";
    throw new Error(`Missing ${missing.join(", ")} (see apps/mobile/.env.example${hint})`);
  }
  const supabaseUrl = env.EXPO_PUBLIC_SUPABASE_URL!.trim();
  const apiUrl = explicitApiUrl || derivedApiUrl!;
  const mapStyleUrl = env.EXPO_PUBLIC_MAP_STYLE_URL?.trim() || defaultMapStyleUrl;
  for (const [name, value] of [
    ["EXPO_PUBLIC_SUPABASE_URL", supabaseUrl],
    ["EXPO_PUBLIC_API_URL", apiUrl],
    ["EXPO_PUBLIC_MAP_STYLE_URL", mapStyleUrl],
  ] as const) {
    if (!isHttpUrl(value)) throw new Error(`${name} must start with http:// or https://`);
  }
  return {
    supabaseUrl,
    supabaseAnonKey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY!.trim(),
    apiUrl,
    apiUrlSource: explicitApiUrl ? "env" : "metro",
    mapStyleUrl,
  };
}
