import { defineProject } from "vitest/config";

// Only plain TypeScript tests run here (lib/: no React Native runtime). Screens (src/) are
// checked by typecheck, the Android bundle (expo export) and by hand in Expo Go (decided
// 2026-12-09: no jest-expo or emulator for now).
export default defineProject({
  test: { name: "mobile", include: ["lib/**/*.test.ts"] },
});
