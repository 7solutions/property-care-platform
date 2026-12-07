# Technical decisions

Short notes on decisions: what, why, date. Newest first.

## 2026-12-07 – Customers and family members

- First half of the customers and properties module (docs/fsd.md §5 B, AP-10 to AP-12); properties, rooms, equipment and the initial inspection follow in the next PR. Invitations (AP-13), communication history (AP-14) and the referral programme (AP-15) come later.
- Portal layout follows the admin portal mockup: side navigation (`nav-width`), page header with breadcrumb, title, status pill and actions, content in cards. Navigation items appear as their modules are built.
- Permissions: `customer.update` and `customer.manageMembers` for office staff, `customer.delete` for admins (§3 role descriptions). Server actions check `canAct` (portal access at aal2 plus the permission); RLS enforces the same.
- Deleting a customer is a soft delete, and only an admin may set or clear `deleted_at` (trigger `app.guard_soft_delete`, generic for later tables). Owners and members lose access at once (`app.is_customer_member`).
- Audit (rule 7): customer status changes and deletion are logged by a trigger (`app.audit_customer`); other edits are not. Family member changes, including the approval right, were already logged.
- An owner always has the approval right (check constraint); `can_approve` matters for family members. Owners and members no longer see removed memberships of their customers.
- Adding a family member: a person already in the tenant is reused; otherwise the server creates a Supabase account without a password and the profile with the service role, then writes the membership with the user's own session (so the audit log has the real actor). If the membership fails, the new account is deleted again. An email that exists elsewhere (another tenant, a removed account) gets the generic "Ovaj e-mail se ne može koristiti", so the form never reveals other tenants' users. A member removed from a customer keeps their account (they may belong to other customers).
- Until invitations exist, a new member cannot log in with a password. Supabase would still let them sign in with a one-time email link if email links are enabled; that only proves they own the email the office entered, and the mobile app does not exist yet. Invitations (AP-13) decide the final activation flow.
- Edits save only if `updated_at` is unchanged since the form was opened (like the version check in §9); otherwise the user is told someone else changed the customer.
- Search: `customer.search_text` is a generated column (name, email, phone, WhatsApp) without Bosnian diacritics, so "jovanovic" finds "Jovanović"; the portal folds the typed text the same way and escapes `%` and `_`. Plain ILIKE without an index is enough for the first version's size (§12: up to 500 properties).
- Country and language names come from `Intl.DisplayNames` (no hand-translated lists); the countries offered are a list of ISO codes in `@pcp/shared`, diaspora countries first.
- Validation schemas live in `@pcp/shared` (`customerInputSchema`, `memberInputSchema`) for the portal now and the REST API later; the database enums are built from the same constants.
- Verified on the dev project with temporary users (24 checks): create, search, status filter, the `updated_at` check, adding a member without a password, `email_exists` for a known email, the profile join, the approval right, the owner rule, audit rows, and admin-only deletion.

## 2026-12-07 – Portal two-factor login

- TOTP through Supabase MFA (docs/fsd.md §9, AP-112). After the password, office staff (admin, dispatcher) without a verified authenticator go to `/login/enroll` (QR code from Supabase plus the key as text, confirmed with the first code); everyone else enters a code at `/login/verify` at every login. A half-finished enrollment is removed before a new one. Technicians, owners and members are never asked; they see the no-access screen.
- The portal requires aal2 for every page except `/login`, `/login/verify` and `/login/enroll`: `proxy.ts` routes from the verified token (`routeRequest`, no extra network call), and pages and server actions check again (`requirePortalPage`, `portalAccess`).
- The database requires it too (rule 3): `app.staff_role()` returns the role only when the token has `aal = aal2`, so every policy and trigger built on the staff role needs two-factor login. A password alone gives a staff member only their own profile, even through the Supabase API directly. Owner/member access (`customer_member`) and the own profile stay at aal1; the mobile app has no two-factor login yet.
- Recovery: an admin at aal2 resets another user's factors on `/users` (never their own). The server action checks the permission (`user.resetSecondFactor`, admin only), reads the target through RLS (same tenant), deletes the factors with Supabase's admin API (`auth.admin.mfa.deleteFactor`), then records the reset with `app.log_mfa_reset`, which checks again that the actor is an active admin of the target's tenant. We do not write to Supabase's `auth` schema: Supabase manages it and may change it on upgrades. If the API call fails, nothing is logged; if logging fails, the admin sees an error and the server logs it. Factors deleted before a later failure are still logged.
- `app.log_mfa_reset` is executable only by the service role. The Supabase API exposes only the `public` schema, so `public.log_mfa_reset` (SECURITY INVOKER, service role only) is the entry point; `app` stays private.
- After a reset, the user's existing session drops to aal1 at its next refresh (verified on the dev project); until then the current access token keeps aal2, at most for the JWT expiry.
- Supabase's default privileges on new public tables differ between projects (older: everything; newer, like our dev project: only TRUNCATE, REFERENCES, TRIGGER). Migration 0005 grants the service role explicit privileges (SELECT, INSERT, UPDATE, DELETE; audit_log SELECT only) and never TRUNCATE, which skips row triggers. Tests run under both defaults. This also fixes the service role, which had no table access on the dev project although the earlier tests passed.
- Verified on the dev project with temporary users: a password gives aal1 and no office data, a wrong code is rejected, the right code gives aal2, a reset deletes the factor and writes the audit row, and logged-in users and anonymous visitors cannot call `log_mfa_reset`.

## 2026-12-06 – Auth and roles

- Supabase Auth, email and password only for now. Users are created by the office (no sign-up page); invitations come later (AP-13, MA-01).
- Users live in `profiles` (not `user`: reserved word, and it would collide with `auth.users`); `profiles.id` is the Supabase auth user id.
- Staff roles (`admin`, `dispatcher`, `technician`) are on `profiles.role`. Owner and member are per customer in `customer_member.role` with `can_approve`.
- A custom access token hook (`public.custom_access_token_hook`) puts only `tenant_id` and the staff role into the JWT. Owner/member access is always checked in RLS through `customer_member` (helper `app.is_customer_member`), never from claims. Every policy also checks `tenant_id`. A role change takes effect at the next token refresh (at most the JWT expiry, 15 minutes).
- RLS helpers live in a private `app` schema. Supabase grants everything on public tables to `anon` and `authenticated` by default, so the migration revokes all and grants only what the policies are written for (e.g. users may update only name, phone, language on their profile; role changes are admin-only, enforced by a trigger).
- Composite foreign keys keep customer, profile and membership in the same tenant; a trigger stops `id` and `tenant_id` from ever changing.
- `audit_log` (rule 7) is written only by triggers: `profiles.role` changes and every insert, update and delete on `customer_member` (full old and new rows, so `can_approve` is included). The actor is `auth.uid()`, or `app.actor_id` set by trusted server code. Rows cannot be changed or deleted: no grants, restrictive RLS policies, and a trigger that also stops roles bypassing RLS (service role, table owner). Only admins can read it.
- A tenant always keeps one active admin: a trigger stops the last active admin from being demoted, soft-deleted or deleted (also through the auth.users cascade and by the service role), with a per-tenant advisory lock against two admins demoting each other at the same time.
- Owners and members lose access to a soft-deleted customer and its memberships (`app.is_customer_member` checks `customer.deleted_at`); office staff still see it.
- The service role has USAGE on the `app` schema and may call the claim helpers, because triggers on its tables use them (found by the last-admin tests: before that, every service-role write to those tables failed).
- RLS is tested in `pnpm check` with PGlite (Postgres in WebAssembly, dev dependency) plus small stand-ins for Supabase (`test/supabase-stub.sql`: roles, `auth.uid()`, `auth.jwt()`, default grants). No Docker or cloud database needed. Tests run each case as each role in a rolled-back transaction, with two tenants.
- Portal: `@supabase/ssr` with cookies; `proxy.ts` (Next 16) refreshes the session and sends visitors to `/login`; pages verify the JWT with `getClaims()` and only admin and dispatcher get past the "no access" screen. New dependencies: `@supabase/supabase-js`, `@supabase/ssr` (official clients), `server-only` (keeps server code out of client bundles), `@electric-sql/pglite` (tests only).
- Session lifetimes from §9 are Supabase project settings: JWT expiry 900 s, refresh token reuse detection. Two-factor login and lockout are open questions (2FA is blocking for production).
- The development Supabase project (`pazikuca-dev`) is in EU West (Ireland), not Frankfurt; kept, because it holds no real data and the region cannot be changed later. Production is created in Frankfurt (see Stack). Public sign-up is off in every project; users are created by the office or the seed.
- Class merging (`cn`) is configured with the design-token names exported by the token generator, so type tokens such as `text-label` and colour tokens such as `text-ink` are not treated as conflicting.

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
