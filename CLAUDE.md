# CLAUDE.md

Guidance for AI coding assistants (Claude Code, Codex) working in this repository.

## What this is

A platform for a property-care service: a company in Gradiška (Bosnia and Herzegovina) looks after empty houses and apartments owned by people who live abroad (mostly Germany, Austria, Switzerland, Slovenia). Technicians visit properties on a schedule, take photos, read meters, report problems and organize repairs; owners see everything in a mobile app and approve costs above their limit.

The full functional specification is in `docs/fsd.md`. Read the relevant section before starting any feature. If the code and the spec disagree, ask instead of guessing.

## Clients and stack

| Part | Path | Technology |
| --- | --- | --- |
| Admin portal + API | `apps/portal` | Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui |
| Mobile app (owners and field technicians) | `apps/mobile` | Expo (React Native), TypeScript |
| Alarm worker (sensor events) | `apps/alarms` | Node.js, TypeScript |
| Database schema and migrations | `packages/db` | PostgreSQL (Supabase, EU region), Drizzle ORM |
| Shared types, validation, permissions | `packages/shared` | TypeScript, Zod |
| Specification and decisions | `docs/` | Markdown |

Package manager: pnpm workspaces. Use one TypeScript version and one lint/format config for the whole repo.

## Language

- Code, comments, commit messages, docs, identifiers, database tables and columns, API paths: **English**.
- User interface: **Bosnian (Latin script) first**, then German and English. All UI text lives in translation files (`locales/bs.json`, `de.json`, `en.json`), never hard-coded in components.

## Rules that must not be broken

1. **Secrets never go into the repository.** No Supabase keys, passwords, API keys or tokens in code or commits. Use `.env.local` (git-ignored) and keep `.env.example` up to date with variable names only.
2. **Every database change is a migration** in `packages/db`. Never edit the database by hand and never run migrations against production. Work against the local or development database only.
3. **Permissions are enforced in the database and the API**, not only in the UI. Every table with customer data has row-level security. An owner must never be able to read another owner's property, even if application code has a bug.
4. **Every table has** `id` (uuid), `tenant_id`, `created_at`, `updated_at`, and `deleted_at` (soft delete), so the platform can later serve several companies.
5. **Money is stored as integer cents** with a currency code (`EUR` or `BAM`). Never use floats for money. The fixed rate is 1 EUR = 1.95583 BAM.
6. **Times are stored in UTC** (ISO 8601) and shown in the user's time zone; properties are in `Europe/Sarajevo`.
7. **Changes to approvals, amounts, statuses, keys and permissions are written to `audit_log`** and are never deleted.
8. **Write endpoints used by mobile apps are idempotent** (`Idempotency-Key` header); the field app works offline and retries.
9. **Photos and PDFs go to object storage** through signed upload URLs; the database stores only references.
10. **Do not add dependencies casually.** Prefer what the stack already provides; explain any new package in the pull request.
11. **UI uses only design tokens.** Colours, type, spacing, radii and sizes come from `docs/design-system/tokens.json` (via `packages/shared/design-tokens`). No hex values, font sizes or pixel spacing typed into components. The rules for components, voice and logo are in `docs/design-system/README.md`. The font is Inter (with `latin-ext` for č, ć, š, ž, đ).

## How to work

- Build **one module at a time**, in this order unless told otherwise: auth and roles → customers and properties → contracts and packages → work orders and schedule → visit reports → quotes and approvals → field app (offline) → sensors and alarms → billing.
- Finish a module end to end (schema, API, UI, tests) before starting the next.
- Use a branch per module (`feature/<module>`), small commits, and a pull request into `main`. `main` must always build and pass tests.
- Write tests for permissions and money calculations first; they are the most expensive bugs.
- When something in `docs/fsd.md` is unclear or missing, write the question in `docs/open-questions.md` and ask, rather than inventing behaviour.
- Keep `docs/decisions.md` updated with short notes on technical decisions (what, why, date).

## Commands

Requirements: Node.js 22.12+ (see `.nvmrc`), pnpm 10 (`corepack enable` picks the version from `package.json`). Run everything from the repo root unless noted.

| Task | Command |
| --- | --- |
| Install | `pnpm install` |
| Environment | copy `.env.example` to `.env.local` and fill in (local or development values only) |
| Dev, all apps | `pnpm dev` (portal, mobile and alarms in parallel) |
| Dev, one app | `pnpm --filter @pcp/portal dev` (http://localhost:3000), `pnpm --filter @pcp/mobile dev` (Expo), `pnpm --filter @pcp/alarms dev` (port `ALARMS_PORT`, default 4000) |
| Test | `pnpm test` (Vitest, all packages), `pnpm test:watch`, one package: `pnpm --filter @pcp/shared test` |
| Lint | `pnpm lint`, `pnpm lint:fix` |
| Format | `pnpm format`, `pnpm format:check` (Markdown is not reformatted) |
| Typecheck | `pnpm typecheck` |
| Everything CI runs | `pnpm check` (format, lint, typecheck, test) |
| Build | `pnpm build` (portal) |
| Migration from schema change | `pnpm db:generate` (writes SQL to `packages/db/migrations`; commit it) |
| Apply migrations | `pnpm db:migrate` (uses `DATABASE_URL` from `.env.local`; refuses when `APP_ENV=production`) |
| Inspect database | `pnpm db:studio` |
| Mutation checks for a migration | `pnpm --filter @pcp/db mutate <set> [--only 3,6-14]` with a set in `packages/db/scripts/mutations/` (e.g. `0027-field-app`): each mutation breaks one rule and the listed tests must fail. Runs on a temporary copy of the migrations (`PCP_TEST_MIGRATIONS_DIR`); never edits files in `packages/db/migrations`, and checks their hashes before and after. Not in CI (about a minute per mutation); run it for every migration with security rules and add the set to the PR |
| Storage buckets | `pnpm storage:setup` (creates or updates the private `property-photos` and `approval-evidence` buckets through the Storage admin API; idempotent; refuses `APP_ENV=production`) |
| Seed | `pnpm db:seed` (development tenant, admin user and optional second admin from `SEED_*` in `.env.local`; idempotent; refuses `APP_ENV=production`) |
| Staff for manual testing | `pnpm db:seed:staff` (one dispatcher who can log in and one technician, who can log in only with `SEED_TECHNICIAN_PASSWORD` set, from `SEED_DISPATCHER_*` and `SEED_TECHNICIAN_*` in `.env.local`, in the seeded tenant; idempotent; runs only with `APP_ENV=development`) |
| Supabase project setup (once per environment) | apply migrations, run `pnpm storage:setup`, then in the dashboard: Authentication > Hooks > Custom Access Token → `public.custom_access_token_hook`; Authentication > Multi-Factor: TOTP enabled (default); JWT expiry 900 s; refresh token reuse detection on; public sign-up off; staff invites: `PORTAL_URL`, redirect allow list and the "Invite user" and "Reset password" email templates (`docs/runbook.md`, "Staff invites"). See `docs/decisions.md` (2026-12-06 auth, 2026-12-07 two-factor, 2026-12-08 staff management) |
| Add a dependency | `pnpm --filter <package> add <dep>`; in `apps/mobile` use `pnpm exec expo install <dep>`; shared versions go in the `catalog` in `pnpm-workspace.yaml` |
| Add a shadcn/ui component | in `apps/portal`: `pnpm dlx shadcn@latest add <component>` |
| Design tokens after editing `docs/design-system/tokens.json` | `pnpm tokens:generate` (rewrites `packages/shared/design-tokens`; commit the result, a test fails if it is stale) |
| Mobile diagnostics | `pnpm --filter @pcp/mobile run doctor` (expo-doctor through `pnpm dlx`, always the latest; `run` is needed because `pnpm doctor` is pnpm's own command); version mismatches with the Expo SDK: in `apps/mobile`, `pnpm exec expo install --check` |
| Field app on a phone (Expo Go) | fill in `apps/mobile/.env.local` (see `apps/mobile/.env.example`), run the portal (`pnpm --filter @pcp/portal dev`) and `pnpm --filter @pcp/mobile dev`, scan the QR code; steps in `docs/runbook.md`, "Field app against the development project" |
| Field app end-to-end on dev | `pnpm e2e:field-visit` (a whole visit through the app's store, queue and API client against the development project and a running portal, plus the sync server: batch vs single endpoints, Idempotency-Key, photo removal, `GET /api/v1/sync`; the app's order sync, office changes, blocking and discard (PR 3b); and the office phone, the last visits and the urgent finding alert with the recorded call (PR 4); `APP_ENV=development` only; cleans up after itself; `docs/runbook.md`, "End-to-end run of the field app visit") |
| Technician profile end-to-end on dev | `pnpm e2e:profile` (the app's profile service against the development project and a running portal: `PATCH /api/v1/me`, a change made offline, Idempotency-Key, direct profile writes refused, the password change with sign-out of other devices and the attempt limit; `APP_ENV=development` only; cleans up after itself; `docs/runbook.md`, "Technician profile and password") |
| Push end-to-end on dev | `pnpm e2e:push` (the app's push registration, the outbox and its 20-second merge, pg_cron's sender `push-send` through pg_net and Expo, the device removed with its secret; a fake Expo token by default, a real phone with `E2E_PUSH_TOKEN`; needs migration 0035 and `pnpm jobs:setup`; `APP_ENV=development` only; cleans up after itself; `docs/runbook.md`, "Push notifications") |
| Map end-to-end on dev | `pnpm e2e:map` (the office location as a tenant setting, `/me` and the order list with GPS through a running portal, today's suggested visit order and "Ruta dana" from the app's code; with `EXPO_PUBLIC_MAPTILER_KEY` in `apps/mobile/.env.local` also MapTiler's style and a tile with the app's User-Agent, and the key's restriction; needs migration 0036; `APP_ENV=development` only; cleans up after itself; `docs/runbook.md`, "Map (MapTiler, field app)") |
| Push texts after editing the `push` section of `apps/mobile/locales/*.json` | `pnpm push:texts` (rewrites `supabase/functions/push-send/texts.json`; commit it, a test fails if it is stale; then `pnpm jobs:setup` on dev) |
| Scheduled jobs on dev (once, after migration 0033) | `pnpm dlx --allow-build=supabase supabase@3.6.0 login` (once per computer), then `pnpm jobs:setup` (marks the database development, Vault secrets, deploys the Edge Functions `jobs-storage-cleanup` and `push-send` and gives them their secrets, `EXPO_ACCESS_TOKEN` from `.env.local` included; never prints them; `--no-deploy` for the database part only; refuses anything but a development database). Production is set up by hand: `docs/runbook.md`, "Scheduled jobs" |
| Run a scheduled job on dev | `pnpm jobs:run <contract_end\|idempotency_expiry\|storage_cleanup\|monthly_visits\|quote_reminders> [--at <ISO time>]` (all tenants of the development project, as pg_cron would at that time; development only) |
| Scheduled jobs end-to-end on dev | `pnpm e2e:jobs` (its own tenant, every job twice, audit, RLS, overlap, pg_cron's runs, and the Storage cleanup through pg_net and the deployed function; `--no-storage` without the function; development only; cleans up after itself; `docs/runbook.md`, "Scheduled jobs") |
| Field app development build | in `apps/mobile`: `pnpm dlx eas-cli@latest build --profile development --platform android` (profiles in `apps/mobile/eas.json`; needs the Expo account and `eas init` first; needed to test sending in the background; `docs/runbook.md`, "Field app development build (EAS)") |
| Field app bundling check | in `apps/mobile`: `pnpm exec expo export --platform android --output-dir <temp dir>` (the Android JavaScript bundle builds; no emulator needed) |

Workspace packages are `@pcp/portal`, `@pcp/mobile`, `@pcp/alarms`, `@pcp/db` and `@pcp/shared`; they import each other as TypeScript source (no build step). Never run `drizzle-kit push`: every change goes through a generated migration.
