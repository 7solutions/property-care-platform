import { existsSync } from "node:fs";
import type { ConfigContext, ExpoConfig } from "expo/config";

// The app's config is app.json; this adds the Firebase config for push on Android (decided
// 2026-12-17). google-services.json is never committed: EAS builds get it from the file
// variable GOOGLE_SERVICES_JSON (a path on the build machine), a local build from
// apps/mobile/google-services.json (git-ignored). Without either, the app builds without push.
// Node runs this file (Expo reads the config), so it is left out of the app's tsconfig.
export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServicesFile =
    process.env.GOOGLE_SERVICES_JSON ??
    (existsSync("./google-services.json") ? "./google-services.json" : undefined);
  return {
    ...config,
    name: config.name ?? "Property Care",
    slug: config.slug ?? "property-care",
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
  };
};
