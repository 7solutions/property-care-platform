This is an Expo/React Native mobile application (owners and field technicians). Prioritize mobile-first patterns, performance, and cross-platform compatibility. The repo-wide rules in `../../CLAUDE.md` apply here too.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Run from `apps/mobile` (or use `pnpm --filter @pcp/mobile <script>` from the repo root).

```bash
pnpm exec expo install <package>  # ALWAYS use instead of pnpm add — resolves SDK-compatible versions
pnpm dev                          # start the dev server (expo start)
pnpm typecheck                    # tsc --noEmit
pnpm run doctor                   # expo-doctor: dependency and config issues (`run`: `pnpm doctor` is pnpm's own command)
pnpm exec expo install --fix      # fix incompatible package versions
```

Lint and format run from the repo root (`pnpm lint`, `pnpm format`). Run lint and typecheck before declaring any task done.

## Navigation & Routing

Expo Router (decided 2026-12-09): routes in `src/app/`, `_layout.tsx` files define navigators; signed-in and signed-out screens are separated with `Stack.Protected`. Plain logic lives in `lib/` (no React Native imports, tested with Vitest in Node); React Native code outside routes lives in `src/` (`components/`, `services.ts`, `session.tsx`). Screens read data only through the repository in `lib/data`, never the API client directly. Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `pnpm dlx eas-cli@latest <command>`.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `pnpm exec expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries (CLAUDE.md, rule 10).
- All UI text lives in `locales/{bs,de,en}.json`, never hard-coded in components.
