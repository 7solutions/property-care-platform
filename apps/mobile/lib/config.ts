export type AppConfig = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** The portal's origin; the API lives under /api/v1. */
  apiUrl: string;
};

type PublicEnv = Partial<
  Record<
    "EXPO_PUBLIC_SUPABASE_URL" | "EXPO_PUBLIC_SUPABASE_ANON_KEY" | "EXPO_PUBLIC_API_URL",
    string
  >
>;

const isHttpUrl = (value: string) => /^https?:\/\/[^/]/.test(value);

/**
 * The app's settings from EXPO_PUBLIC_* variables (apps/mobile/.env.local). These end up in the
 * app bundle, so only public values belong here: the Supabase URL, the anon key, the API URL.
 */
export function readConfig(env: PublicEnv): AppConfig {
  const missing = (
    ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_ANON_KEY", "EXPO_PUBLIC_API_URL"] as const
  ).filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new Error(`Missing ${missing.join(", ")} (see apps/mobile/.env.example)`);
  }
  const supabaseUrl = env.EXPO_PUBLIC_SUPABASE_URL!.trim();
  const apiUrl = env.EXPO_PUBLIC_API_URL!.trim().replace(/\/+$/, "");
  for (const [name, value] of [
    ["EXPO_PUBLIC_SUPABASE_URL", supabaseUrl],
    ["EXPO_PUBLIC_API_URL", apiUrl],
  ] as const) {
    if (!isHttpUrl(value)) throw new Error(`${name} must start with http:// or https://`);
  }
  return { supabaseUrl, supabaseAnonKey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY!.trim(), apiUrl };
}
