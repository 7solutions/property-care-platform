# Technical decisions

Short notes on decisions: what, why, date. Newest first.

## 2026-12-07 – Work orders, checklists and the schedule

- Work orders and schedule module (docs/fsd.md §4, §4.1, §5 E AP-40 to AP-43; §8). Day view and map (AP-42), subcontractors (AP-91), checklist answers and report submission (visit reports module), and pausing visits while the owner stays (arrivals) come later.
- Tables: `work_order` and `checklist_template`, with the base columns (rule 4). Types: visit, intervention, arrival preparation, final cleaning, seasonal, sensor installation, initial inspection. Origins: package, alarm, owner, finding, arrival, office. Priorities: low, normal, high, urgent. Planned times are `window_from`/`window_to` in UTC (rule 6); forms take local times in Europe/Sarajevo, 08:00–10:00 when only a date is given. Field columns (start, finish, start GPS, time spent) and `parent_id` exist for the next modules.
- Status (`app.work_order_rules`, migration 0014):
  - Draft and scheduled follow the plan for every caller: scheduled once both a time and a technician are set, a draft otherwise.
  - The office cancels (a reason is required, also while awaiting approval) and restores; a restored order is a draft or scheduled again and its reason is cleared. A cancelled order can only be restored.
  - In progress, completed, reviewed, invoiced, awaiting approval and rejected are never set from the portal, and orders in those statuses are not changed there. The field app and later modules set them.
  - The technician must be an active profile with role technician in the same tenant.
  - Property, contract, visit month, visit number and origin never change. Only admins soft delete.
  - Audit (rule 7): status, technician, window, cancel reason and deletion. Templates: items, active and deletion.
- Checklist templates: items `{ id, text, photoRequired, perRoom }`, per work order type and optionally per package; one active template per tenant, type and package (the default has no package). A work order copies the items when its template is set, so template edits never reach existing orders. The template must be active, of the order's type and of the tenant. Admins edit templates (`checklist.manage`), dispatchers read them. Orders entered by hand get the type's default template unless another is chosen.
- Monthly visits (AP-40): `public.generate_monthly_visits(month, tenant)` creates the package's visits per month as drafts for every contract that runs in the month (active, or ended within it), with the package's template or the default visit template. It is idempotent through a unique key on (contract, month, visit number) that also covers cancelled and deleted visits, so they are never recreated. Every month a contract touches gets all its visits (pro-rata comes with AP-34). Only this month or later. Office staff run it for their tenant from the schedule ("Generiši posjete za <mjesec>"); the service role or the owner (a future monthly job) for one tenant or all. It runs as the caller, so RLS still applies to office staff.
- Technician access is written but switched off: `app.technician_access_enabled()` returns false (migration 0013), and every technician policy requires it. When the field app has two-factor login, a one-line migration replaces it to return true; the aal2 rule of `app.staff_role()` stays on top. Once on, a technician reads their assigned orders (scheduled, in progress, completed), those orders' properties, rooms and equipment, and the access details only while an order is open (scheduled or in progress). Never contracts or customers. Tested with the switch on and off.
- Schedule (portal `/schedule`, schedule mockup): a week per technician (Monday first, local days), unassigned drafts beside it. Native HTML5 drag and drop moves an order to a technician and day, keeping its local time of day and length (no new dependency); a "Rasporedi" form does the same with keyboard or touch. Technicians have no area of their own, so a row shows the areas of that technician's orders in the week. Three size tokens were added for it (`schedule-label-width`, `schedule-day-min`, `schedule-aside-width`).
- Seed: development visit checklists, a default plus one each for Basic, Comfort and Premium (not the company's real lists).

## 2026-12-07 – Contracts, packages and the price list

- Contracts and packages module (docs/fsd.md §5 D, AP-30 to AP-32; §8). PDF contract and e-signature (AP-33), pro-rata changes (AP-34) and a second authenticator per user come later.
- Tables: `area`, `package`, `contract`, `service_catalog_item`, `service_price`, all with the base columns (rule 4). Money is integer cents with a currency (rule 5). Prices are the final price the customer pays. Whether VAT has to be shown separately is an open question for the accountant.
- Areas replace the free-text `property.area` (migration 0012). Each tenant's distinct texts, trimmed and compared case-insensitively, become areas, keeping the first spelling. Area names are unique per tenant, case ignored. Admins add areas on the price list page. The migration is split from 0011 so drizzle-kit never has to ask whether `area` was renamed.
- A contract copies its package's name, visits per month, included services, currency and price when it is created. A draft that changes package copies the new package's terms. Package price changes never reach existing contracts. The package must be active and not deleted.
- Who does what: office staff (aal2) read packages, areas, the price list and contracts. Dispatchers create and edit draft contracts at the package price (`contract.draft`). Only admins activate contracts, set another price, change limits on active contracts, end them, change their package, delete drafts, and edit packages, areas and prices (`contract.manage`, `contract.changePackage`, `package.manage`, `priceList.manage`). The owner reads their own active and ended contracts (`app.is_customer_owner`, migration 0010). Family members and technicians read none, and owners never see drafts.
- Rules in the database (`app.contract_rules`, migration 0011). They apply to every role, including the service role and the table owner, unless noted:
  - Once a contract is active, its package, price, currency, start date and package terms never change.
  - Limits, response deadline, authority, notice period, notes and the end date still change on an active contract; only an admin may change them.
  - An ended contract is locked.
  - Active contracts of one property may not overlap. The check takes an advisory lock per property.
  - At most one draft per property (partial unique index).
  - Only drafts are deleted (soft delete, admins).
  - Customer and property never change, and the property must belong to the customer (composite foreign key on `property(id, customer_id)`).
- Ending: the end date is the contract's last day. An end date in the past sets the status to `ended` at once. One that passes later is derived by `app.contract_effective_status` in SQL and `effectiveContractStatus` in `@pcp/shared` until a daily job exists (open question).
- "Promijeni paket" (admins) first writes a draft for the new package, keeping the limits and authority. It then sets the current contract's end date to the day before the new start. If ending fails, the draft is deleted again. The draft is activated as usual.
- Defaults (decided 2026-12-07): 50 € without approval, 150 € emergency limit, 48 h owner response deadline, 30 days notice. In marks at the fixed rate.
- Money in forms is typed in the Bosnian format ("1.250,50") and parsed as text into cents, never through floating point (`centsField`). It is shown with `Intl.NumberFormat` ("1.250,00 €", "293,37 KM").
- Audit (rule 7): a generic trigger (`app.audit_columns`) logs the listed columns: all of them on insert, the changed ones on update.
  - Package: price, currency, active and deletion.
  - Contract: status, package, price, currency, dates, limits, deadline, notice, authority and deletion. Notes are not logged.
  - Service price: price, currency and deletion.
  - Service: approval rule, active and deletion.
- Dev seed: four areas, Basic 39 €/1 visit, Comfort 79 €/2, Premium 149 €/4, and five extra services at the same price in every area. These are marked as development values; the admin sets the real ones.
- The users page warns when a tenant has only one active admin (decided 2026-12-07: at least two admins).

## 2026-12-07 – Properties, rooms, equipment and the initial inspection

- Second half of the customers and properties module (docs/fsd.md §5 C, AP-20 to AP-22). The timeline (AP-23), property checklist items (AP-24) and the referral programme (AP-15) come later.
- Tables: `property`, `property_access`, `room`, `asset`, `inspection`, `inspection_room`, `photo`, `inspection_addendum`, all with the base columns (rule 4). Composite foreign keys keep every row in its property and tenant, and triggers stop a property from moving to another customer, and rooms, equipment, access and inspection rows from moving to another property. History stays with the owner it belongs to.
- Permissions: office staff (aal2) read and write; `property.delete` and `inspection.addendum` are admin only. Owners and members read their own properties, rooms and equipment (`app.is_property_member`), and the initial inspection with its rooms, photos and addenda only once it is completed (`app.is_completed_inspection_member`). These helpers are in migration 0008 because the policies in 0009 call them. Technicians have no access yet; that comes with work orders.
- Access details (key, codes, neighbour) are visible to office staff only (§12). The audit log records which fields changed (`{"changed": ["door_code"]}`), never the values, because admins read the audit log and codes do not belong in a permanent record. Property status and deletion, and inspection completion, are audited too. Deleting a property is an admin-only soft delete (`app.guard_soft_delete`).
- The inspection is its own table for now (one initial inspection per property, partial unique index). It will be linked to work orders later. It starts as a draft. Completing it needs the inspection date. The database then records `completed_at` and `completed_by` (the actor), copies every active room and its current name into `inspection_room`, and locks the record. From then on no change or deletion of the inspection, its rooms or its photos is allowed for any role, including the service role and the table owner (triggers that check no role), and TRUNCATE is refused by a trigger as well as by the grants. A room removed later still shows under the name it had then.
- Corrections to a completed inspection: an admin adds an addendum (text, author, date) shown below it; the original never changes. Addenda are append-only: only below a completed inspection, author must be the logged-in admin (RLS), never updated or deleted (no grants plus a trigger).
- Meter readings of the initial inspection are kept in `inspection.meters` (JSON per meter type). The `meter_reading` table in §8 belongs to work orders (FA-26) and comes with them.
- Photos (rule 9): a private Storage bucket `property-photos` (10 MB, JPEG/PNG/WebP), created by `pnpm storage:setup` through the Storage admin API (idempotent, refuses `APP_ENV=production`). No migration writes to Supabase's `storage` schema, and there are no storage policies for logged-in users, so the only ways in are signed URLs made by the server.
  - Upload: the server action checks the permission and the draft through RLS, builds the path itself (`{tenant}/{property}/{inspection}/{photo}.jpg`, ids only), and returns a signed upload URL. The browser first reads the capture time from the original's EXIF (`readExifCaptureTime` in `@pcp/shared`, which uses the time-zone offset tags or else Europe/Sarajevo). It then resizes the photo to at most 1600 px as a JPEG on a canvas (no new dependency; the result has no EXIF) and uploads it straight to Storage. A confirm action checks that the object exists with an allowed type and size (read from Storage, not from the browser) and writes the photo row with the user's session; `uploaded_by` is always the logged-in user (trigger). If the check or the insert fails, the object is removed.
  - Viewing: rows come through RLS, then the server signs their paths for 10 minutes. Removing a photo from a draft deletes the row (refused once completed), then the object.
  - Uploads that are requested but never confirmed leave an object without a row. See the open question.
- Form helpers moved to `@pcp/shared/fields` (shared by customers and properties): Bosnian number format (`1.234,5`), whole numbers, ISO dates, GPS as "lat, lng" copied from a map, rounded to six decimals.
- Verified on the dev project with temporary users (51 checks). Through the real APIs: property, access with field-only audit, rooms, equipment, the draft, a real signed upload of a JPEG, the confirm step, a signed view link returning the same bytes, and the bucket rules (no overwrite, no non-images, no direct upload or download for logged-in users, no public access). In one rolled-back transaction on the dev database: completion, the room snapshot, the lock (also for the service role), the admin addendum, and owner visibility after completion. Completion was rolled back because a completed inspection can never be deleted, so the dev project keeps no test residue. The browser part (EXIF read, canvas resize, PUT) has only been compiled and checked by type so far, not yet tried in a browser.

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
