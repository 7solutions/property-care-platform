# Technical decisions

Short notes on decisions: what, why, date. Newest first.

## 2026-12-06 – Design tokens in code

- `packages/shared/design-tokens` is generated from `docs/design-system/tokens.json` by a small script (`pnpm tokens:generate`, Zod-validated, no new dependencies). The generated files are committed; a test fails when they are out of date.
- Outputs: `tokens.css` (CSS variables with the token names, light on `:root`, dark under `prefers-color-scheme` unless `<html class="light">`, or forced with `<html class="dark">`), `tailwind.css` (Tailwind v4 theme), `index.ts` (typed values in pixels, camelCase keys).
- Tailwind: colours are `@theme inline` references to the variables so they switch with the theme (`bg-surface`, `text-ink-muted`); spacing, radii, sizes and type are literal theme values (`p-4`, `rounded-lg`, `h-control-height`, `text-body`). Tailwind's default spacing scale stays available because shadcn/ui components use it; the token steps have the same values.
- Portal: shadcn/ui variables are mapped onto tokens, so its components follow the design system without editing them. The `dark:` variant follows the same rule as the tokens. Font is Inter via `next/font` with `latin-ext`; favicon is the logo mark (`app/icon.svg`, a test keeps it equal to the design-system file).
- Mobile: `lib/theme.ts` builds a theme object (colours per theme, spacing, radii, sizes, text styles with letter spacing converted to points); `useTheme()` picks it from the system colour scheme. The app is still light-only (`userInterfaceStyle: "light"` in `app.json`) and Inter is not loaded yet; both come with the first mobile screens (they need `expo-system-ui` and `expo-font` with an Inter package).
- ESLint rejects hex colours in `apps/**` code as a guard for rule 11.

## 2026-12-04 – Workspace scaffold

- pnpm workspaces with a `catalog` in `pnpm-workspace.yaml`, so TypeScript, React, Zod, Vitest and lint tools have one version across all packages.
- TypeScript is held at 6.0.x: TypeScript 7 is out, but typescript-eslint supports only versions below 6.1. Revisit when it adds support. Expo SDK 58 also targets 6.0.
- React is pinned to 19.3.0, the version Expo SDK 58 expects, and the portal uses the same version.
- Internal packages (`@pcp/shared`, `@pcp/db`) export TypeScript source directly; Next.js transpiles them (`transpilePackages`), Metro and tsx handle them natively. No build step and no extra bundler.
- One ESLint flat config (`eslint.config.mjs`) and one Prettier config at the root. Markdown is excluded from Prettier so the spec keeps its hand-written tables.
- Tests: Vitest for everything that does not need a React Native runtime. Mobile component tests will need jest-expo; to be added with the first mobile screens.
- Alarm worker runs TypeScript with tsx (dev and start). Node's built-in type stripping does not resolve extensionless imports used across the workspace. Revisit when the worker is deployed (a bundled build may be preferable).
- Database driver: postgres.js with `prepare: false`, compatible with the Supabase transaction pooler. Drizzle Kit loads `DATABASE_URL` from the root `.env.local` and refuses to run with `APP_ENV=production`.
- Every table spreads `baseColumns` from `packages/db/src/schema/columns.ts` (`id`, `tenant_id`, `created_at`, `updated_at`, `deleted_at`; timestamps with time zone).
- Money helpers in `@pcp/shared`: integer cents, conversion EUR/BAM at 1.95583 with BigInt arithmetic, rounding half away from zero (symmetric for negative amounts). Confirm the rounding rule with the accountant when billing is built.
- Portal UI: shadcn/ui initialised with its default preset (Base UI primitives, `cn` helper, lucide icons, Geist font with Latin Extended for Bosnian letters).
- Translations: plain JSON in each app's `locales/` folder with a small typed helper and a test that all languages have the same keys. An i18n library (language switching, plurals, formatting) is chosen when the first module needs it.
- Mobile: Expo blank TypeScript template, no navigation yet (Expo Router preferred when screens start).

## 2026-12-04 – Stack

- One language for everything: TypeScript.
- Admin portal and API in one Next.js app; mobile apps in Expo (React Native) with shared types.
- PostgreSQL on Supabase (EU, Frankfurt) for relational data, auth, file storage, realtime and row-level security. Firebase was rejected because reporting, billing and relations between customers, contracts and work orders are much simpler in SQL.
- Drizzle ORM for typed queries and migrations.
- Offline field app: PowerSync or expo-sqlite with custom sync (to be decided when the field app module starts).
- Separate Node.js worker for sensor events so portal load never delays alarms.
- Monorepo with pnpm workspaces.
- Alternative considered: separate NestJS backend. Cleaner separation but roughly twice the code; may be revisited if the API grows beyond what Next.js route handlers handle well.
