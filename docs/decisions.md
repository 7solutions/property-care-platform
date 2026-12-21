# Technical decisions

Short notes on decisions: what, why, date. Newest first.

## 2026-12-21 – Map PR A: the visit order, the office location and the map in the field app

Plan approved by the user on 2026-12-21 (FA-02 M, AP-42 S). PR A is the field app; PR B the portal's day map, picking a location on a map, and taking a property's location from a visit. Migration 0036, mutation set `0036-office-location` (15 mutations, all detected).

- **Suggested visit order** (`dayRoute` in `@pcp/shared/route`, the same code in the app and, in PR B, the portal):
  - A day's route holds the orders whose window starts that day, whatever their status, so a number stays put while the day goes on.
  - Planned times win: orders are grouped by the start of their window. Within a group, the next stop is the nearest to the last place with GPS (straight-line, haversine), starting at the office.
  - A place without GPS goes last in its group, without a distance. Ties go by order id.
  - It is a suggestion, never stored, and there is no manual reordering (decided). Road routing is the later "S" route optimization. No geocoding for the pilot (decided).
- **Office location:** a tenant setting (`settings.officeLocation`, six decimals), as the office phone.
  - Admins set it on Postavke > Teren through `public.set_office_location`: both coordinates or neither, ranges checked, audited, a repeat writes nothing.
  - Staff read it through `public.office_location`, and the app gets it in `GET /api/v1/me` (`officeLocation`), so it is on the phone offline.
- **Order list:** the field order summary now carries the property's GPS. A copy on the phone from before reads as none.
- **In the app:**
  - "Danas" is in the suggested order, numbered, with the distance from the office or the previous stop.
  - "Ruta dana" opens Google Maps directions through the open stops with GPS, from where the phone is: at most ten stops, Google's limit of nine waypoints.
  - "Mapa" (`src/app/(app)/map.tsx`) shows today's orders as numbered markers (done ones muted), the office, and the phone's position. A tapped marker opens the order.
  - Without a connection, a style that loads, or any place with GPS, the screen shows the ordered list with the reason, never an empty screen.
- **Map library:** MapLibre React Native (`@maplibre/maplibre-react-native` 11, new architecture, Expo config plugin; a new development build). No Google SDK.
- **Tile provider: OpenFreeMap** (changed by the user on 2026-12-21, before the PR was merged; it first used MapTiler). The style is OpenFreeMap's Liberty (`https://tiles.openfreemap.org/styles/liberty`, OpenStreetMap data).
  - Why: no key and no account, commercial use allowed, no usage limits, run by a Hungarian company (Hyperknot Software Kft.) on servers in Germany and Finland. MapTiler's Free plan is non-commercial only (the pilot would have needed Flex, $30/month), its app keys can only be restricted by a User-Agent anyone can copy, and it is Swiss with no published DPA.
  - Accepted: no SLA, the service may stop without notice. The app already falls back to the ordered list, so a technician can still work. OpenFreeMap has no DPA for its public service (independent controller); it receives only the phone's IP address and tile requests.
  - The style URL is configuration, not code: `EXPO_PUBLIC_MAP_STYLE_URL` in the app (empty is the default, `defaultMapStyleUrl` in `@pcp/shared/route`), and a portal equivalent in PR B. Self-hosting OpenFreeMap or a paid provider is a different URL (`docs/open-questions.md`, before scaling).
  - Attribution: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", always visible, each part a link (OpenFreeMap's required text, `mapAttribution`). With another provider's style, MapLibre's attribution shows what the style's sources name.
  - Tiles stay in MapLibre's own cache. No offline downloads: OpenFreeMap allows only small ones, and the list covers working offline.
  - Nothing to keep secret: there is no key, so no key handling, User-Agent restriction or EAS secret (`docs/runbook.md`, "Map (OpenFreeMap, field app)").

## 2026-12-21 – Development on a changing LAN address

The computer's LAN address changes with the network (192.168.88.18 one day, .253 the next), and each change meant editing `EXPO_PUBLIC_API_URL` and `DEV_ALLOWED_ORIGINS` by hand.

- **Field app:** with `EXPO_PUBLIC_API_URL` empty, a development bundle (`__DEV__`: Expo Go and development builds) calls `http://<Metro's host>:3000`, the host taken from `Constants.expoConfig.hostUri` (`lib/config.ts`).
  - Only for a private IPv4 address (RFC 1918). Through the tunnel (`*.exp.direct`), on `localhost` (the phone itself) or a public address, the app still asks for the variable.
  - A set `EXPO_PUBLIC_API_URL` always wins, and the existing warning about a wrong LAN address applies only to it.
  - A release build never derives the address: `EXPO_PUBLIC_API_URL` stays required (the production API is HTTPS on its own domain).
- **Portal:** in the development server phase, `allowedDevOrigins` holds every private LAN IPv4 address in Next.js' wildcard form (`10.*.*.*`, `172.16.*.*`–`172.31.*.*`, `192.168.*.*`; one `*` per label, so `192.168.1.1.example.com` does not match), plus `DEV_ALLOWED_ORIGINS` for other host names. A test runs Next.js' own matcher on them. `next build` and `APP_ENV=production` use none of it.
- **Why it is safe enough:** the allowance covers only the dev server's own resources (`/_next`, the hot reload socket), only for pages served from a private address, and only while `next dev` runs. The API's rules (session, RLS) are unchanged.

## 2026-12-17 – Push notifications (field app, PR B of profile and push)

Plan approved by the user on 2026-12-17. Migration 0035, mutation set `0035-push-notifications` (47 mutations, all detected). **Replaces the 2026-12-15 decision that local notifications are enough for the pilot.**

- **What is sent:** what the technician sees of an order. An order is theirs while it is scheduled or in progress and not removed (the same orders the app shows as open). A trigger on `work_order` writes the outbox `push_message`:
  - `assigned`: the order became theirs (scheduled with them, or moved to them from another technician).
  - `rescheduled`: a new time window on an order that stays theirs.
  - `unassigned`: taken away: another technician, back to draft (no window or no technician; the status follows the data), or removed.
  - `cancelled`: cancelled while theirs.
  - Never on a suggestion (`suggested_technician_id`), a description or a priority, and not on the technician's own start and finish.
- **Merged for 20 seconds:** one waiting message per user and order. A newer change replaces it and waits 20 seconds again. "Assigned" then taken away before it went: nothing is sent. "Assigned" then a new window: still "assigned" (with the new window). A message already sent is never changed; the next change writes a new one.
- **What a message carries:** the order's id and the kind (`data`), and a title and body with the date and time in Sarajevo time, in the user's app language (else the profile language). Never the property, the owner or the address: push goes through Expo and Google. The texts are in the app's locales (`push` section); `pnpm push:texts` copies them to `supabase/functions/push-send/texts.json`, and a test fails when the copy is stale.
- **Sender:** the Edge Function `push-send` (service role), started by pg_cron through pg_net every 30 seconds, only when a message is due (`app.request_push_send`, the URL in Vault `pcp_push_function_url`, the jobs' shared secret `pcp_jobs_secret`).
  - `public.push_claim` marks due messages "sending" and returns them with the user's devices and language. Messages of users with notifications off, without a device, or removed are skipped. A claim left "sending" for 5 minutes is claimed again.
  - Expo gets one message per device, in requests of 100. A message is sent when at least one device took it.
  - A failure is tried again after 1, 2, 5, 15, then every 60 minutes, for 24 hours; then it is failed. A newer waiting change of the same order replaces a failed one.
  - `DeviceNotRegistered` (in the ticket, or in the receipt read after 15 minutes, every 15 minutes) removes the device.
  - Finished messages are deleted after 7 days; tickets after a day.
  - `EXPO_ACCESS_TOKEN` (a function secret, from the organization's robot user) is sent to Expo when set. Expo's "enhanced security for push notifications" can then be turned on.
- **Devices:** `push_device`, one row per app installation (the app's own id and secret in SecureStore, not per user).
  - The signed-in staff member (two-factor login) registers the phone: `POST /api/v1/push-devices` → `public.register_push_device`. A phone that changes hands moves to the new user; a token is never kept twice.
  - At sign-out the app removes it with the device's secret and **without a session** (`DELETE /api/v1/push-devices/{installationId}`, `x-device-secret`, always 204; the server keeps only the secret's SHA-256). Offline, the removal waits and goes at the next start. The installation then gets a new id and secret, so a late removal can never take away the next user's registration.
  - Users read and write none of the push tables; the sender's steps and the removal are for the service role only.
- **In the app:** registration after sign-in and when Expo's token changes.
  - The notification permission (Android 13+ `POST_NOTIFICATIONS`) is asked at sign-in and when the profile switch is turned on. The phone registers as soon as the permission is given (`lib/push/permission.ts`).
  - The app does not trust `canAskAgain`: when the app is blocked, Android answers at once without a dialog. In the first development build (2026-12-21) the dialog never showed: the permission was asked only when the screens first mounted after sign-in, and only if `canAskAgain` allowed it.
  - At start and on every return to the foreground the app compares the permission with the last one it saw (SecureStore). One given in the phone's settings registers the phone at once, without a new sign-in.
  - At start the app asks only on a phone where it never asked before (SecureStore `push-permission-asked`). This covers technicians who signed in before the app asked at sign-in. Sign-in and that first start share one dialog. A push while the app is open syncs the orders at once. A tapped push opens the order (assigned, rescheduled) or the list (unassigned, cancelled). Local notices stay only for description and priority changes (the window comes as push), and follow the notification setting. Expo Go has no push on Android: there the app registers nothing.
- **Build:** `app.config.ts` adds `android.googleServicesFile` from the EAS file variable `GOOGLE_SERVICES_JSON`, or from the git-ignored `apps/mobile/google-services.json` for a local build. `eas.json` names each profile's EAS environment. The `expo-notifications` config plugin is added. A new development build is needed.
- **No new dependencies** (`expo-notifications`, `expo-crypto` and `expo-secure-store` are already in the app).

## 2026-12-17 – Technician profile (field app, PR A of profile and push)

Plan approved by the user on 2026-12-17 (two PRs: A the profile, B push). Migration 0034, mutation set `0034-technician-profile` (24 mutations, all detected; a 25th, the removed-user check inside `update_my_profile`, is left out as equivalent: `app.tenant_id()` already refuses a removed user).

- **What the technician changes:** their own name, phone, app language and notification setting, on the app's profile screen. The "Moji nalozi" header shows their name.
  - Everything goes through `public.update_my_profile(jsonb)` (only the keys given; validated: name 1–100 characters, the office phone's rule for the phone, bs/de/en or null for the language). Staff need two-factor login (aal2); owners and members may still rename themselves. **This changes the 2026-12-07 rule that staff keep their own profile at aal1:** a password alone no longer lets staff change anything (no screen used the aal1 rename; `two-factor.test.ts` now checks the refusal).
  - The direct column grants of 0002 (`UPDATE (full_name, phone, language, updated_at)` for `authenticated`) are revoked: no user writes `profiles` directly any more. Role, tenant, e-mail, removal and assignments stay with the office, as before (role guards of 0002/0019, work order RLS); the tests check each.
  - Name and phone changes are audited by a trigger, whoever makes them (`audit_profile_contact`); language and notifications are not.
  - New columns: `profiles.app_language` (null: the phone's language; `language` stays the language of e-mails and documents) and `profiles.push_enabled` (default on).
- **API:** `PATCH /api/v1/me` (Idempotency-Key; `api_idempotency` now accepts PATCH) returns the profile as `GET /api/v1/me`, which now includes `phone`, `appLanguage` and `pushEnabled`.
- **Offline (a deviation from the plan):** the plan sent profile changes in the `/sync` batch. The batch and the app's queue are built around work orders (commands per order, blocking per order), so a profile change instead waits on the phone (SecureStore, one waiting change per user; a newer edit merges into it with a new key) and is sent right after each order sync, before the profile is read again. A change left waiting at sign-out stays under that user's id and is sent at their next sign-in.
- **Password change:** `POST /api/v1/me/password` with the current and the new password (12–72 characters).
  - The API checks the current password with Supabase Auth (a sign-in on a throwaway client, signed out locally right away), sets the new one as the caller's own session (`PUT /auth/v1/user` with the caller's token: Supabase Auth then ends the user's other sessions and keeps this one) and signs out the others once more explicitly (`signOut(token, "others")`). This device stays signed in. Not through the admin API: `updateUserById` with a password ends every session, this one too (found by the end-to-end run on dev).
  - Attempts are kept in `password_change_attempt` (service role only): at most 5 failures in 15 minutes, then 429 `too_many_attempts`; attempts older than a day are deleted on the way. A change is audited (`password_changed`, never the password). The Idempotency-Key body hash is made from the user id, never from the passwords.
  - Never stored on the phone: without a connection the app says so.
- **Language in the app:** the choice is applied at once (texts swapped, the signed-in screens remounted, back on the profile) and kept on the phone and the server; "Jezik uređaja" follows the phone.
- **Notifications:** with the setting off, the app shows no local notices about office changes. **Push replaces the earlier decision that local notifications are enough for the pilot** (2026-12-15): the server sends push messages on assignment, a new time window, unassignment (an order returned to draft too) and cancellation (PR B, "Push notifications" above; corrected there: description and priority are not pushed). Local notices then stay only for description and priority changes the app notices itself, and follow the same setting.
- **Error texts:** new reasons `name_invalid`, `phone_invalid`, `language_invalid`, `current_password_wrong`, `password_weak`, `too_many_attempts` (texts in bs/de/en); new API error code `rate_limited` (429).
- **No new dependencies.**

## 2026-12-17 – Scheduled jobs

Plan approved by the user on 2026-12-17, with their answers and additions. Migration 0033, mutation set `0033-scheduled-jobs` (39 mutations, all detected).

- **Where they run:** pg_cron inside the Supabase database, not the alarm worker (one more thing that must stay up) or GitHub Actions (secrets and database access outside Supabase).
  - The database jobs run in `app.run_job(job, now, tenant)`, for every tenant in turn. Only the database owner (pg_cron) may call it.
  - The Storage cleanup runs in the Edge Function `jobs-storage-cleanup`, because objects are removed only through the Storage API, never from `storage.objects`. pg_cron calls `app.request_storage_cleanup()`, which posts to the function through pg_net with the URL and a shared secret from Vault (`pcp_jobs_function_url`, `pcp_jobs_secret`). The function checks the secret (`PCP_JOBS_SECRET`, compared in constant time; it is deployed without JWT verification) and calls three service-role functions: `storage_cleanup_begin`, `_candidates` and `_finish`.
  - Schedule (UTC): contract end 00:30, key expiry 00:35, Storage cleanup 00:45, monthly visits 01:00 on days 20–31, quote reminders every 15 minutes. Monthly generation runs every day from the 20th to the end of the month, so a missed 20th is made up the next day; the later runs create nothing new.
- **Seeing that a job ran:** table `job_run`, one row per job, tenant and run, with status (running, succeeded, failed, skipped), counts and a short error. Admins of the tenant read it (RLS). Runs older than 90 days are deleted by the key expiry job.
  - The portal's "Zakazani poslovi" page (Postavke, `jobs.view`, admins) shows each job's health: ok, late (no success within 26 hours for the daily jobs, 1 hour for the quote reminders), failed or never run.
  - The dashboard shows admins a notice when a job needs attention.
- **Safe to run twice:**
  - Every job is idempotent: the monthly visits have a unique key, and reminder states and contract ends are set once.
  - An overlapping run (advisory lock per job and tenant, or a run still `running`) is recorded as `skipped`. A `running` row older than an hour is marked failed, `abandoned`.
  - A failing tenant is rolled back alone (subtransaction) and recorded as failed; the other tenants still run.
- **Never against production from a development machine:**
  - The development scripts (`pnpm jobs:setup`, `pnpm jobs:run`, `pnpm e2e:jobs`) refuse unless `APP_ENV=development` and the database itself is marked development.
  - The marker is the one-row table `app.deployment` (`app.environment()`), set once per project. **Exception to rule 4:** it is a setting of the database, not tenant data, so it has no `tenant_id` or soft delete.
  - Shorter cleanup ages (used by the end-to-end run) are accepted only by a database marked development; anywhere else they are raised to 1 day and 7 days.
- **Monthly visits (on the 20th):**
  - They stay unassigned drafts. The job suggests the technician of the property's most recent visit that is not cancelled, if that technician is still active (`work_order.suggested_technician_id`). The suggestion gives no access. The office confirms it in the schedule with one click ("Dodijeli: <ime>"), which is the real assignment. Later push notifications fire on assignment only, never on a suggestion.
  - The "Generiši posjete" button suggests the same way.
  - Each visit has a nominal date: the month's first day plus (k − 1) × days in month ÷ visits per month (`app.visit_date`), or its time window once planned. A contract ending during the month gets only the visits whose nominal date is on or before its end date. Before, every month a contract touched got all its visits. Pro-rata billing is still AP-34.
- **Contract end (daily):** active contracts whose end date has passed become `ended`. The audit entry has no person and names the job (`audit_log.job`, from `app.job`).
  - When a contract ends, by the job or by hand, its unassigned draft visits after the end date are cancelled (`cancel_reason = 'contract_ended'`, audited).
  - Visits with a technician (assigned drafts, scheduled or in progress) are left alone and listed for the office in "Posjete nakon kraja ugovora" on the dashboard (`public.visits_after_contract_end()`, runs as the caller).
  - `contract_rules` (0026) now lets exactly one change through on a contract past its end date: active → ended.
- **Quote reminders (until notifications exist):** for sent quotes, `quote.owner_reminder_at` is set once 24 hours before the deadline, and `quote.dispatcher_alert_at` once at the deadline. `quoteReminderState` uses them. Quotes with the alert set are listed for dispatchers and admins in "Neodgovorene ponude" on the dashboard. The notifications module will send on these states.
- **Storage cleanup (daily):** under each tenant's prefix in `property-photos` and `approval-evidence`, it removes objects without a row that are older than a day (unconfirmed uploads), and the objects of photos removed more than 7 days ago (grace period decided by the user). The photo is then marked `storage_removed_at`. It removes at most 500 objects per tenant and run, in batches of 100; what is left is removed the next night.
- **Key expiry (daily):** deletes `api_idempotency` rows past `expires_at` (30 days).
- **Deploy:**
  - Development: the user runs `supabase login` once, then `pnpm jobs:setup`. The secret goes straight from Vault into the function's secrets and is never printed.
  - Production: by hand from `docs/runbook.md`, "Scheduled jobs".

## 2026-12-16 – Field app: urgent finding test on dev, "Hitno" made distinct, history for open orders

Field test of PR #21: an issue the technician meant as urgent raised no alert and no prompt, and the order detail said the earlier visits were not loaded.

- **What the data showed** (order of "Stan broj 17", 16.12.2026). Both issues are stored with urgency `high` and no `field_alert` exists. The answers' Idempotency-Key responses show the phone sent `normal`, then one change to `high`, and never `urgent`. The alert, the prompt and the portal behaved as decided ("only Hitno"); the middle choice ("Visoko"/"High") was taken for the urgent one.
- **Change:**
  - "Hitno" is now a red choice, with a line under the urgency row that says what each level does: Hitno alerts the office and asks for a call; Visoko is to be fixed soon, without a call.
  - The card's answer logic and the prompt rule moved to `lib/visit/answer.ts`, with tests that choosing Hitno saves `urgent` and asks for the call.
- **History:**
  - The server gives it only while the order is open, so a completed order showed "not loaded yet" for ever. The section is now shown for open orders only.
  - An open order without a copy fetches it at once (and keeps it) instead of waiting for the next sync.
  - Checked on dev: `field_recent_visits` for the technician's open order on that property returns 2 visits that the app's schema accepts.

## 2026-12-16 – Field app: one local database connection and one write queue

Bug found testing PR #21 in Expo Go: tapping "U redu" on several checklist items quickly showed "Uncaught (in promise) Error: database is locked". The answers were stored, but a save could have failed for real.

- **Cause:** every visit-store transaction used expo-sqlite's `withExclusiveTransactionAsync`, which opens a **second connection** for the transaction. Any write on the main connection meanwhile (the queue marking commands done, the order sync writing its copy, another answer's transaction) failed at once with `database is locked`, because no busy timeout was set. The screens fired the saves without handling the rejection, so it surfaced as a red toast.
- **Fix:**
  - One connection per JavaScript runtime (`src/local-db.ts`), shared by the screens, the queue, the order sync and the background task (all through `src/field.ts`). It opens with `PRAGMA journal_mode = WAL` and `busy_timeout = 5000`, so a second runtime (a background task started while the app is not running) waits instead of failing.
  - Every statement and transaction goes through one FIFO queue (`lib/visit/serial-db.ts`). Transactions are `BEGIN IMMEDIATE … COMMIT` on the same connection, so no statement lands inside another caller's transaction and a user action simply waits a few milliseconds for the sync's write. A failed write rolls back alone; the queue goes on. Inside a transaction only its `tx` handle may be used (the outer one would wait for the transaction itself).
  - The tests use the same queue over node:sqlite, with every statement yielding to the event loop. `lib/visit/concurrency.test.ts` runs 60 answer saves at the same time as the queue sending and the order sync writing, and checks that every answer and command is stored and sent once, in order. Without the queue, 4 of its 5 tests fail.
  - `service.sync()` never rejects: a failure of the phone's database stops the run (`stopped: "storage"`, shown like "waiting to send") and the next sync tries again.
  - Screens start saves through `useSave` (`src/save.ts`, `lib/visit/save.ts`). A failure shows "Promjena nije sačuvana" with "Pokušaj ponovo" (the same save again, safe because a failed save stored nothing) or "Odustani" (the card shows the stored answer again). Reads that screens show use `quietly`, which keeps what is shown. No promise from a screen is left unhandled.

## 2026-12-15 – Field app, PR 4: urgent findings, office phone, last visits, access details

Decided with the user on 2026-12-15 (answers to the PR 4 plan).

- **Urgent finding (FA-32):** only urgency "Hitno" (`urgent`) on an issue raises an alert.
  - Table `field_alert` (migration 0032), one row per answer. Written only by the trigger `app.raise_field_alert`, and only when a technician at aal2 saves the answer (the office entering a report raises none). Audited (`insert`).
  - The app shows a prompt "Hitan nalaz – odmah pozovite kancelariju" with a call button at the moment the technician picks "Hitno", and a red banner with the button on the item while it stays urgent. Nobody watches the portal at night, so the alert alone is not enough.
  - Tapping call queues a new command `urgentCall` (`POST /api/v1/work-orders/{id}/urgent-call`, idempotent, also in `POST /api/v1/sync`). It runs after the answer that raised the alert. `public.record_urgent_call` stores the first tap's time (capped to now) on the alert and audits it; it returns null when the finding has no alert. After submit the call is not recorded (the order is closed and the server would answer 404).
  - The portal polls `GET /api/v1/field-alerts` (office staff, RLS) every 30 s: a list "Hitni nalazi" on the dashboard with "Preuzeto" (`public.acknowledge_field_alert`, first one counts, audited), and a banner with the count on every other page. "Preuzeto" is a server action, not a cookie-authenticated POST route. Push and email come with the notifications module.
- **Office phone:** `tenant.settings.phones` is a map by kind; the pilot has `office` only, so an on-call number can be added later.
  - Set by admins in Postavke > Teren through `public.set_tenant_phone` (6–15 digits, +, spaces, ( ) / -; audited).
  - Read by staff through `public.tenant_phones`, and sent to the app in `GET /api/v1/me` (`phones`).
  - The app keeps the profile and fetches it again at most every 30 minutes after a sync, so a changed number arrives without signing in again. "Pozovi kancelariju" is on the order detail, the profile and the urgent prompt.
- **Last visits:** `GET /api/v1/work-orders/{id}/history` (`public.field_recent_visits`), for the technician of an open order only.
  - It returns the property's last 3 published reports (reviewed or invoiced), newest first: type, completion time, findings (item, room, result, note, urgency, resolved on site) and meter readings. No prices, internal or owner notes, or names.
  - The app keeps them in a new local table `order_history` (step 3). They are fetched after each order sync when missing or older than 6 hours (at most 10 per sync), and removed with the order or once it is no longer open. Photos of the last visit (FA-12) are later (`docs/open-questions.md`).
- **Access details:** still memory only. They are now hidden after 10 minutes, as soon as the app leaves the front (`background` or `inactive`), when the order is no longer open, and on sign-out (the screen unmounts) (`lib/visit/access.ts`).
- **Fix in the visit service:** a change saved while the orders were being pulled was left for the next trigger; the run now loops until nothing is left.
- Mutation set `0032-field-completion` (26 mutations, all detected). The E2E run (`pnpm e2e:field-visit`) covers the phone, the history, the alert with the recorded call and "Preuzeto".

## 2026-12-15 – Field app, PR 3b: offline orders, conflicts and sending in the background

The app side of PR 3 (the server was 3a, below). Commands still go one by one through the single endpoints; the batch endpoint can wait (decided by the user, 2026-12-15).

- **The phone's copy of the orders (FA-04):**
  - New local tables `order_cache`, `sync_state` and `office_change`, per user id (`lib/visit/sql.ts`, step 2). Access details are not part of an order detail, so they are never stored.
  - `syncOrders` (`lib/offline/sync.ts`) calls `GET /api/v1/sync?since=&held=` page by page. It keeps the changed details, drops orders no longer assigned, and fetches an assigned order the copy lacks or has an older version of.
  - Held orders (those the phone holds a visit of, at most 200) are named once per sync, so the server can say which were cancelled.
  - Screens read through `createOfflineRepository` (`lib/data/offline.ts`). "Moji nalozi" and the order detail come from the copy and are read again after every sync. Without a connection they say how old the copy is, by the server's clock (the cursor). The profile (`me`) is kept for offline use. Access details and the server's report are always fresh requests.
- **One sync for both directions:** the visit service sends the queue, then brings the orders up to date, so the server already has this phone's changes. It runs:
  - at start and when the app comes back to the front;
  - when the connection returns (`expo-network`'s listener);
  - after every change;
  - from the timer: every 30 s while something waits, every 5 min otherwise;
  - in the background (`expo-background-task`, at least 15 min apart on Android; iOS decides).
  The screens and the background task share one service per user (`src/field.ts`), so they never send the same queue at once.
- **Waiting after a failed try:** a command that fails for want of a connection or with server trouble waits 30 s, then 1, 2, 4 and 8 min, at most 15 min (`retryDelayMs`, column `command.next_attempt_at`). Only the timer honours the wait. A change, the connection coming back, the app coming to the front and "Pošalji ponovo" send at once.
- **The office's changes (fsd §7: office data wins):**
  - A changed time window, description or priority of an order already on the phone is kept for a banner on the order detail ("Kancelarija je promijenila nalog", dismissible).
  - It also gives a local notification (`expo-notifications`, "Kancelarija je promijenila nalog: <objekat>"); tapping it opens the order.
  - Android gets a notification channel before the permission is asked (Android 13 asks only once a channel exists). Refused or unavailable notifications leave the banner.
  - The first fill of the copy reports nothing. A change nobody sees (only `updatedAt`) reports nothing either.
- **Blocking (the PR 3 decision):**
  - A held order no longer assigned is blocked "unassigned". Its data and queue stay on the phone, and there is no discard button.
  - When the order is assigned back, sync unblocks it and puts its failed commands back in the queue, which is sent at once.
  - A held order the server reports as cancelled is blocked "cancelled". Only then does "Odbaci lokalne podatke" appear, with a confirmation; it deletes the draft, its commands and its photo files (`store.discard`, refused otherwise).
- **Removing one's own photo before submit (decided 2026-12-14, docs/open-questions.md):**
  - The photo is hidden at once, taken off its meter reading (as the server does) and `DELETE /work-orders/{id}/photos/{photoId}` is queued after the photo's own upload.
  - The local row and file stay (`visit_photo.removed_at`) until the visit is finished or discarded.
  - A meter reading without a photo is listed again under "Završi posjetu".
- **Rejection reasons in the technician's language:**
  - The app keeps the server's `reason` with a failed command (`CommandError.reason`; errors stored before 3b read as null).
  - It shows `visit.rejection.<reason>` from `locales/{bs,de,en}.json` (`lib/visit/rejection.ts`). An unknown or missing reason gets a general text; a photo file gone from the phone has its own text. The server's English message is never shown.
  - A test checks that every reason in `rejectionReasons` has a text in all three languages.
- **New dependencies (all Expo modules, installed with `expo install`):**
  - `expo-network`: the connection listener.
  - `expo-notifications`: local notifications only, no push.
  - `expo-background-task` and `expo-task-manager`: the background sync. The task is defined in global scope (`src/background.ts`, imported by the root layout). It is registered only where the system says background tasks are available, so it does nothing harmful in Expo Go.
  - `expo-dev-client`: for the development build.
- **Development build:**
  - `apps/mobile/eas.json` has a `development` profile (development client, internal distribution, Android APK), plus `preview` and `production`.
  - The Expo account and `eas init` are the owner's steps. The Android package name is `com.sevensolutions.pcp.field` (answered 2026-12-15). Steps: docs/runbook.md, "Field app development build (EAS)". Expo Go still runs the app; the background task is tested in the development build, since Expo Go is not a reliable place for it.

## 2026-12-15 – Portal: dates and times in one format, one submission per form, LAN address in development

An order was scheduled at 02:26 instead of 14:26. The native `type="time"` input followed the Windows locale (12-hour, AM/PM). The same order was saved twice, 2.4 s apart. The portal had been opened at its LAN address, where the dev server blocked the page's scripts.

- **One format in every language and browser:**
  - Dates are dd.mm.yyyy and times are 24-hour HH:mm, both typed and shown.
  - The inputs are text fields (`components/ui/date-time-input.tsx`): `DateInput` and `TimeInput` replace every native date, time and datetime-local input. This covers work orders (create, edit, "Rasporedi", the schedule), contracts (start, end, change of package), quotes (proposed date, time of a written approval), assets and the initial inspection.
  - On leaving the field, a value that parses is rewritten in the standard form (8.3.2027 → 08.03.2027, 1426 → 14:26), so the office sees how it was read.
  - The time of a written approval is now two fields (`messageDate`, `messageTime`).
- **The server parses** (`formDate` and `formTime` in `@pcp/shared/date-input.ts`, used by the form schemas):
  - Dates: dd.mm.yyyy with optional leading zeros, trailing dot and spaces ("8. 3. 2027."), or an ISO date.
  - Refused dates: slashes (the browser's US order), two-digit years, impossible dates, years outside 1900–2100.
  - Times: 14:26, 14.26, 1426, 9:05, 905, 9.
  - Refused times: AM/PM (never guessed), 24:00, seconds.
  - New error key `invalidTime`.
  - The API (`/api/v1`) stays strictly ISO.
- **Europe/Sarajevo:**
  - Storage is unchanged: UTC instants, converted from local time in Europe/Sarajevo.
  - A time skipped by the spring change does not exist (28.03.2027 02:30) and is refused.
  - The hour that occurs twice in October is taken as winter time (the later one).
- **Display:**
  - `formatDate` and `formatDateTime` give "08.12.2026" and "08.12.2026 14:05" in bs, de and en. Previously they gave the long month name, and 12-hour times in English.
  - The schedule header is "07.12.2026 – 13.12.2026" and day columns are "Pon 07.12.".
- **Pickers next to the fields** (added on request before merging):
  - **Dates:** a calendar button opens shadcn/ui's Calendar in a Popover (`components/ui/calendar.tsx`, `popover.tsx`, restyled with design tokens).
    - Weeks start on Monday. Month and day names follow the UI language (bs, de, en-GB).
    - Today is marked as today in Europe/Sarajevo, not in the browser's zone.
    - The picked day is written into the field as dd.mm.yyyy. Typing keeps working.
    - The day is read from the Date's local year, month and day, and the calendar is opened at noon. This makes the written day the day shown in any browser zone, including days where midnight does not exist (`lib/date-picker.ts`).
  - **Times:** a clock button opens a list from 00:00 to 23:45 in 15-minute steps. It opens on the typed time's step; other minutes can still be typed.
  - **Keyboard:** the calendar's arrow keys come from react-day-picker. The time list takes arrows, Page Up/Down, Home and End. Escape closes and returns the focus to the button; a pick returns it to the field.
  - **New dependencies:** `react-day-picker` (^10) and `date-fns` (^4), the standard dependencies of shadcn/ui's Calendar. date-fns also provides the calendar's month and day names. Popover is Base UI, already in the portal.
- **One submission per form:**
  - `useGuardedActionState` (`lib/use-guarded-action-state.ts`, `lib/submit-guard.ts`) drops a submit while the previous one is still running. useActionState would otherwise queue it and run it after the first.
  - All portal forms use it except the login steps and drag-and-drop in the schedule. Buttons stay disabled while saving.
- **Idempotency of the portal's create actions: not now.**
  - Browsers do not retry a POST on their own, and with scripts running the guard stops the second click.
  - The duplicate came from the plain browser submit that a page falls back to when its scripts are blocked (the LAN case below).
  - A server-side form token (one per form load, kept with the Idempotency-Key store) would also cover that case and the back button. It is worth it for work orders if duplicates appear in staging; noted in docs/open-questions.md.
  - Rule 8 (mobile writes) is unchanged.
- **LAN address in development:**
  - `allowedDevOrigins` in `apps/portal/next.config.ts` is read from `DEV_ALLOWED_ORIGINS` (comma-separated host names) by `lib/dev-origins.ts`, for the development server phase only.
  - It is empty when `NODE_ENV` or `APP_ENV` is production, and never `*` or `**`.
  - Steps: docs/runbook.md, "Portal opened by the computer's LAN address".

## 2026-12-15 – Field app, PR 3a: offline sync on the server

PR 3 (offline) is split in two (decided 2026-12-15): 3a is the server (this entry), 3b the app (offline repository, conflicts, sending when the connection returns, background, a development build). docs/fsd.md §7 and §9.

- **Idempotency-Key store** (rule 8, migration 0031, table `api_idempotency`):
  - **What is kept:** the answer to a write, per user and key, with the request it answered: method, path and the SHA-256 of the body as canonical JSON (keys sorted, `canonicalJson` in `@pcp/shared`).
  - **Same request again:** the stored answer, without running the write again (also after the order was submitted).
  - **Same key, another request** (another body, order or endpoint): 422 `idempotency_key_reused`, nothing written. Keys are per user: another user's identical key is theirs.
  - **Only successful answers are stored.** A refusal depends on the order's state at that moment: an order assigned back to the technician has to accept the same command again (the app keeps a reassigned order's commands until then, decided 2026-12-15). The plan said 2xx and 4xx; refusals were left out for this reason. The database refuses anything but a 2xx answer to a POST, PUT or DELETE under `/api/v1/`.
  - **30 days** (decided 2026-12-15, instead of 7): `expires_at` defaults to `now() + 30 days`. An expired key is no longer answered and may be used again. The rows are deleted by the scheduled jobs module (`docs/open-questions.md`).
  - **Access:** written and read only through `public.save_idempotent_response` and `public.idempotent_response` (SECURITY DEFINER, as the calling user, staff at aal2 only). Users may select their own rows and write none. The service role may read and delete (for the expiry job).
  - **Not stored:** `POST /uploads` (it only signs a fresh upload URL, and a stored one would expire) and every GET (so access details never land in the store).
  - If storing fails after the write succeeded, the write's answer is returned and the error logged: a retry runs the write again, which every write allows.
- **One implementation for every write** (`apps/portal/lib/reports/commands.ts`):
  - A command names its single endpoint (`commandRoute` in `@pcp/shared`) and runs the same service function with the same body schema. The single routes (`start`, `answers`, `meter-readings`, `photos`, `photos/{photoId}`, `submit`) are one line each: `commandEndpoint(request, "<type>", params)`. The batch calls the same executor.
  - Tests: per command type, the same writes and the same answer both ways, the same refusals, and a source check that every write route uses the executor. The dev end-to-end run compares the real rows and answers of a whole visit sent both ways.
- **`POST /api/v1/sync`:** `{ commands: [{ id, type, workOrderId, photoId?, body }] }`, 1–50 commands, run in order. `id` is the command's Idempotency-Key and `body` the single endpoint's body. The answer is `{ results: [{ id, status, body }] }`, each exactly what the single endpoint would answer.
  - After a refused command, the later commands of the same order are not run: 424 `skipped`, reason `earlier_command_failed`, with the refused command's id. They may depend on it, e.g. a submit after a refused answer.
  - After a server failure (500), every later command is skipped. The app sends skipped commands again.
  - Types: `start`, `answers`, `meterReadings`, `photo` (the confirm), `removePhoto`, `submit`. Photo uploads stay outside: the app asks `POST /uploads` for a URL and uploads the file before the batch confirms it.
- **`GET /api/v1/sync?since=&held=`** (field API: the caller's own token, RLS):
  - `assigned`: every order assigned to the caller now (scheduled, in progress, completed), with `updatedAt` as its version. It is the full truth: a held order missing from it was reassigned, cancelled or closed.
  - `changed`: the details of orders changed since `since`, oldest first, as `GET /work-orders/{id}` gives them (no access details). About 20 per answer (`more` and a new `cursor` when there are more); orders changed at the same instant (the monthly job saves many at once) stay on one page.
  - `cursor`: one minute before now, so a change being saved meanwhile is not missed; a repeated detail is harmless.
  - `cancelled`: which of the `held` orders (at most 200) were cancelled while still assigned to the caller (`public.field_cancelled_orders`). Only then may the app offer "Odbaci lokalne podatke", with a confirmation (decided 2026-12-15). Reassigned, deleted and other people's orders are never named.
- **Version and conflicts (fsd §7, §9):** field data wins, so report writes carry no version check (no 409 on a stale version). Office data (date, assignment) wins: the app learns it from `GET /sync` and blocks a reassigned order until it is assigned back (3b). `updatedAt` is the version the app compares.
- **Removing a photo before submit** (decided 2026-12-14, `DELETE /api/v1/work-orders/{id}/photos/{photoId}`, `public.remove_work_order_photo`):
  - Allowed while the order is in progress: for a technician only their own photos (`uploaded_by`), for office staff any. A photo of another order, or none, is 404 `photo_not_found`.
  - Soft delete (`deleted_at`), written to `audit_log` (`delete`, with the order, answer, room, path and uploader). Removing again is a no-op.
  - A meter reading that used the photo loses it, so submit asks for a new meter photo (decided 2026-12-15).
  - The Storage object stays until the scheduled jobs module removes the objects of removed photos.
  - Technicians lost the outright `DELETE` on photo rows (policy `photo_delete`, office only now): what they record on site is evidence of the visit.
- **Removed photos no longer count anywhere.** Two gaps were found and fixed in 0031: `submit_work_order` still counted a removed photo for an item that needs one, and the owners' `owner_report.photo_count` counted removed photos. The report read (`getReport`) leaves them out.
- **Rejection reasons:** every API error now carries `reason`, a code from `rejectionReasons` in `@pcp/shared` (e.g. `item_not_on_checklist`, `room_not_on_property`, `answer_first`, `not_in_progress`, `incomplete`, `photo_not_found`, `not_own_photo`, `idempotency_key_reused`), next to `code`, `message` (English, for logs) and `details`. The portal maps the database's messages to reasons (`lib/reports/errors.ts`). An unknown refusal has `reason: null`, and the app shows a general text. The app's translations come in 3b.
- **Mutation set** `0031-field-sync` (28 mutations, all killed). It replaces `0030-submit`, because 0031 replaces `submit_work_order` again; the 0029/0030 rules are mutated on the definition in force.
- **No new dependencies** (hashing with `node:crypto`).

## 2026-12-13 – Field app, PR 2: visit execution

The technician starts the visit, works through the checklist by room, takes photos, reads the meters and sends the report, through the existing `/api/v1` report endpoints (FA-11, FA-20..FA-22, FA-24, FA-26).

- **Every action is a command, written to the phone first.** Start, answer, photo, reading and submit each write the local draft and a command in one SQLite transaction (`apps/mobile/lib/visit/store.ts`). The command's id is made on the phone and sent as the `Idempotency-Key`. A photo makes two calls, with the keys `<id>:upload` and `<id>:confirm`. The screens read only the local draft and never call the network; the visit service (`lib/visit/service.ts`) sends the queue in order while the app is in the foreground: at start, when the app comes back, after every change and every 30 s while something waits. Sending in the background is PR 3.
- **Queue rules** (`lib/visit/runner.ts`):
  - No connection, timeout or 5xx: the queue stops and tries again later; nothing is lost.
  - 401: it stops (the session is gone).
  - 403/404: the order is marked "no longer assigned" on the phone and its queue stops. The other orders go on. Nothing is deleted. The screens say "Nalog više nije dodijeljen vama – pozovite kancelariju." Conflict handling comes in PR 3.
  - Any other refusal (400, 409, 422): that command is marked failed with the server's reason, and the queue goes on. A newer command for the same answer, reading or submit closes an older failed one ("superseded"), so a corrected answer or a second submit doesn't leave a dead entry behind. A pending command is never replaced: order matters.
- **The only automatic deletion:** once the server has accepted the submit and nothing of that order is pending or failed, the draft and its photo files are removed from the phone. Everything else stays until it is sent.
- **Per user:** every local row carries the user id. Another technician who signs in on the same phone neither sees nor sends the first one's drafts. **Unsent data blocks sign-out**: the profile shows "Imate neposlane podatke (n)…" and a "Pošalji ponovo" button.
- **Resuming (FA-24):** the draft survives closing the app. A visit in progress on the server but not on this phone (reinstall, another phone) is taken over from `GET /work-orders/{id}/report`. When the order is opened during a visit, a copy of it (never the access details) is kept in the draft, so the visit screens open without a connection.
- **Start (FA-11):** the phone's position (the last known one if it is at most 2 min old and within 100 m, else a fix, at most 10 s). Beyond 200 m from the property, or without a position, the app warns, and the technician may start anyway. The distance rule is shared (`startTooFar`, `@pcp/shared`).
- **Photos (FA-22):** the camera's picture is resized to at most 1600 px on the longer side (JPEG 0.8) and written to the app's documents folder before the visit records it. Then the upload is queued: a signed upload URL, then the confirm. The capture time comes from EXIF (`DateTimeOriginal` with its offset, then `DateTimeDigitized`, then `DateTime`) and falls back to the time the photo was taken in the app. Resizing drops EXIF, so it is read first. The position is the phone's when the photo is taken.
  - Android may stop the app while the camera is open. Where the photo belongs is written down before the camera opens, and `ImagePicker.getPendingResultAsync` returns the picture on the next start.
- **Photo by item and room** (migration 0028): the confirm takes `itemId` (+ `roomId`) instead of the server's answer id, which the phone doesn't know offline. `public.work_order_photo_answer` checks that the item is on the order's checklist copy, that the room belongs to the order's property (not deleted) and matches "per room", and that the item is answered. It returns the answer id. Photo `latitude`/`longitude` columns have the same range check as the start position.
- **Required photos (FA-21):** `submit_work_order` (0016) requires a photo only for items marked "photo required", and not when the answer is "couldn't check". That is FA-21; nothing changed. The app shows the same list before sending (`missingForSubmit`, shared), and the server's list when it refuses with 422.
- **Meter readings (FA-26):** the order detail now gives each meter its last two readings from earlier visits (`public.work_order_meter_history`, SECURITY DEFINER, only for the open order's technician, because RLS shows a technician only their own orders' readings). The warning shows on the phone at once, with `meterWarning` in `@pcp/shared`, by the same rule as `app.meter_warning`; a parity test compares the two on 17 cases.
- **Meter photo required (FA-26, decided 2026-12-14, migration 0029):** every reading needs a photo of the meter. `submit_work_order` refuses the report while a reading has no photo, or only a removed one, and lists those readings under `missingMeterPhotos` in the 422 details. A meter without a reading needs none. The shared `missingForSubmit` checks the same, so the app's "Završi posjetu" lists the meter before sending. The portal's report entry got a photo per meter as well (`ReadingsForm`; the photo is saved with the reading), because the office enters reports in the pilot and could otherwise not send any with readings. Meter photos are shown with their meter, not among the general photos; owners see them in the published report.
- **A repeated submit after auto-publishing (migration 0030):** with "publish clean reports at once" (AP-45) a technician's report goes straight to reviewed, which technicians no longer read. Two consequences surfaced in the dev end-to-end run of 2026-12-14. First, the submit succeeded, but the API's answer (the report, read again as the technician) was a 404. Second, the same submit sent again (the app retries a submit whose answer it lost) found no order. The app takes a 404 for "no longer assigned", so a successful visit would have been shown as reassigned. Now `submit_work_order` answers the order's own technician with the state, and the API returns `{ workOrder: { id, status } }` when the published report can't be read. Every other report function still hides a published order from the technician. 0030 replaces the function of 0029, so the mutation set (`0030-submit`) mutates 0030.
  - **Bug fixed in 0028:** `app.meter_warning` divided, and numeric rounding counted use of exactly three times the previous rate as "unusual". It now cross-multiplies (exact). The shared version uses integer thousandths and milliseconds.
- **Time spent:** defaults to the minutes since the start (at most 1440); the technician can change it.
- **Expo APIs** (checked against the SDK 58 docs and the installed types): `expo-location` (foreground permission, last known and current position; no timeout of its own, so the app adds one), `expo-image-picker` (camera with EXIF, pending result), `expo-image-manipulator` (the `ImageManipulator.manipulate(...).resize().renderAsync()` API; `manipulateAsync` is deprecated), `expo-file-system` (`File`, `Directory`, `Paths`, `File.upload` with a binary PUT), `expo-sqlite` (`withExclusiveTransactionAsync`), `expo-crypto` (`randomUUID`).
- **Expo Go is still enough.** A development build becomes necessary only for: location or uploads in the background (PR 3), an encrypted database (SQLCipher), and our own texts in the system's permission dialogs. The texts are already in `app.json`; Expo Go shows its own.
- **New dependencies (apps/mobile),** all via `expo install` at the SDK 58 versions: `expo-location`, `expo-image-picker`, `expo-image-manipulator`, `expo-file-system`, `expo-sqlite`, `expo-crypto` (purposes above). There are no new dependencies elsewhere. The logic is tested in Node with `node:sqlite` (built into Node 24) behind the same small database interface as expo-sqlite.
- **Design tokens:** `size.photo-thumb` (72 px) for thumbnails.
- **End-to-end on dev:** `pnpm e2e:field-visit` (`apps/mobile/e2e/visit.e2e.mts`, the first end-to-end script kept in the repo; the earlier ones were throwaway scripts). The visit runs through the app's own store, queue and API client against a running portal. It covers the start with position, answers, the 422 lists (missing photo, missing meter photo), the photo confirm with item and position, refused foreign item, foreign room and impossible position, the meter warning on both sides, idempotent replays (also of a submit after auto-publishing), the completed submit with its finding, a reassignment while offline (blocked, kept, nothing sent) and two technicians on one phone. It needs `tsx` and `@types/node` as dev dependencies of `apps/mobile`, both already in the repo's catalog.
- **Planned for PR 3 (decided 2026-12-14):** the technician deletes their own photo before the report is sent (soft delete, audited, the Storage object removed by the cleanup job), and the server returns refusal codes that the app translates, instead of the English messages the app shows now. Server side built in PR 3a (2026-12-15, below).

## 2026-12-09 – Field app, PR 1: technician login, "Moji nalozi", order detail

The field app comes in four PRs: 1 foundation (this one: login, list, detail, online and read-only), 2 visit execution (start, checklist, photos, meters, submit through the existing `/api/v1` report endpoints), 3 offline (local storage, outbox, sync, server-side Idempotency-Key store), 4 completion (urgent finding alerts FA-32, recent visits, office phone, field test on a real phone). Pilot on Android first.

- **Technician access is on** (migration 0027): `app.technician_access_enabled()` returns true. Two-factor login was the condition (2026-12-07), and `app.staff_role()` still returns a role only at aal2, so a technician with a password alone sees nothing. Technicians see the work orders assigned to them and those orders' properties, rooms and meters, as before (migration 0013, now tested with the switch on).
- **Access details** (key location, door and alarm codes, neighbour) are not part of the order detail:
  - `GET /api/v1/work-orders/{id}/access`, called only when the technician taps "Prikaži podatke za pristup". Only the order's technician, at aal2, while the order is scheduled or in progress; otherwise 404 (403 for office staff, who read them in the portal). Permission `workOrder.viewAccess` (technician only).
  - It calls `public.work_order_access`, a SECURITY DEFINER function that checks the same rules and writes an `audit_log` row on every successful read: action `read` (new value of the enum), actor, the access row, and the work order and property in `new_values`. A refused read writes nothing.
  - The technician branch of the `property_access` policy is gone (office only now), so the table can't be read around the audit. `GET /work-orders/{id}` says only whether details exist (`hasAccessDetails`, from `work_order_has_access_details`, which reads and audits nothing). An access row with every field empty counts as none.
  - The app keeps the details in the screen's memory only, never on disk, and drops them when the screen closes. Each tap is a new, audited request.
- **API** (bearer token, aal2, technician or office staff, RLS as the caller): `GET /api/v1/me`, `GET /api/v1/work-orders?from&to` (local dates in Europe/Sarajevo, default today plus 7 days, at most 31 days; orders in progress and overdue ones (scheduled, window before today) always included, whatever the range; completed ones only in the range. The dev end-to-end run caught a first version that counted every scheduled order before the end of the range as overdue), `GET /api/v1/work-orders/{id}`. Responses are built and validated with the Zod schemas in `@pcp/shared` (`field.ts`); the app parses every response with the same schemas, so a mismatch fails loudly instead of showing a wrong screen. Grouping for the list (`groupFieldOrders`) is shared and tested.
- **Onboarding on the web:** technicians are invited like office staff (invite, set password, set up the authenticator on `/login/enroll`), with the same status rules. On a phone, the enroll page also offers an "open in authenticator app" button (`otpauth://totp/` link; only that scheme is passed through). After that, the portal shows only `/login/field-app` ("Postavljanje završeno – prijavite se u aplikaciji") to technicians; every other page redirects there. Two-factor setup is web only: the app refuses a login without a verified factor and says where to set it up.
- **App login:** password, then the six-digit code (`mfa.challengeAndVerify`), then `GET /api/v1/me`: only technicians with a tenant get in; anyone else is signed out with a message. A stored session counts at start only if it is aal2 and still a technician's.
- **Sessions follow Supabase's defaults:** the access token expires after 900 s, refresh tokens are revocable (sign-out, removal bans the account) and reuse detection is on. No device binding: this is the 2026-12-07 answer in `docs/open-questions.md` ("Revocable is enough; no device binding"), not a new question. The session lives in the keychain/keystore (`expo-secure-store`) through a small chunking adapter (SecureStore warns above about 2 KB per item; a Supabase session is larger). Tokens refresh only while the app is in the foreground.
- **Offline storage (for PR 3): expo-sqlite with our own sync**, no sync framework. PR 1 already prepares for it:
  - Screens read through one repository interface (`lib/data`); PR 1's implementation calls the API, PR 3 puts a SQLite-backed one in front with the same methods, plus commands (start, answer, photo, submit) that go through an outbox.
  - The API client classifies failures as retryable (offline, timeout, 5xx, 408, 429) or permanent (401, 403, 404, 409, 400/422, invalid response); the outbox will retry only the first kind.
  - Ids of new records will be made on the phone (UUIDs), so a retried command creates nothing twice; the report endpoints already accept client ids for answers, readings and photos. Every entity in the API carries its id and orders their `updatedAt` for sync.
  - Only the session goes to SecureStore; work data will go to SQLite.
- **App structure:** Expo Router (routes in `apps/mobile/src/app`, protected routes for signed-in and signed-out), plain logic in `apps/mobile/lib` (tested with Vitest in Node), React Native code in `apps/mobile/src`. UI language from the device (`expo-localization`; German and English, Bosnian otherwise). Inter in four weights; each type token names its font file, because Android doesn't switch font files by weight.
- **Mutation checks** now use a tool in the repo, `packages/db/scripts/mutate.ts`, with one set of mutations per migration in `scripts/mutations/`. Earlier runners were throwaway scripts that wrote the mutant into the real migration file and restored it afterwards; twice an interrupted run left a mutant behind, the second time in the function that guards door and alarm codes (caught before anything was committed or applied). The tool never writes `packages/db/migrations`: it copies the folder to a temporary directory, mutates the copy, and the test harness loads it through `PCP_TEST_MIGRATIONS_DIR`. It runs the tests once unmutated first and checks the hashes of the real files before and after.
- **Defence in depth on the order checks:** a test writes a dispatcher straight into `technician_id` (triggers and foreign keys off, as a data bug would) and confirms that the access function, `work_order_has_access_details` and `app.open_assigned_order` still refuse that dispatcher. Without it, the role check in `app.open_assigned_order` could be dropped and no test would notice, because the assignment rules alone keep office staff out of `technician_id`.
- **Testing the app:** Vitest for the logic, `expo export --platform android` as the bundling check, an end-to-end script against the dev project and the local portal, and a manual check of the screens in Expo Go. No jest-expo or emulator for now (decided 2026-12-09).
- **New dependencies (apps/mobile),** all installed with `expo install` at the SDK 58 versions:
  - `expo-router` with its peers `react-native-safe-area-context`, `react-native-screens`, `expo-linking`, `expo-constants`: navigation, Expo's recommended router.
  - `@supabase/supabase-js`: the same auth client as the portal.
  - `expo-secure-store`: the session in the keychain/keystore.
  - `expo-font`, `@expo-google-fonts/inter`, `expo-splash-screen`: Inter (design system) without a flash of the system font.
  - `expo-localization`: the device language.
  - `zod` (already in the repo's catalog): the response types.
  - All of them run in Expo Go, so no development build is needed yet.

## 2026-12-09 – Contract trigger fix (migration 0026)

- **Bug:** `app.contract_rules` (migration 0011) read `pkg.price_cents` in a price check that runs on every insert and update. `pkg` is a `record` that's assigned only when the package changes. PL/pgSQL plans an expression the first time it runs, and to do that it needs the record's shape. So on a fresh database connection, an update without a package change failed with "record pkg is not assigned yet" for every role, until an insert had run on that connection. That covered activating a contract, changing its limits and setting its end date. The end-to-end runs missed it because each one inserted a contract on the same connection first.
- **Fix:** the check now reads `package_price`, an integer set in the same branch as `pkg`. Nothing else changes.
- **Tests:** they reproduce a fresh connection with `discard plans` before each update, for admin, dispatcher, the service role and the table owner. The quotes test no longer skips the triggers to set an end date. The other `record` variables in the migrations are always assigned before they're read.
- **Database tests:** they run at most two Vitest workers, in their own group. Each worker holds a full PGlite database (about 1 GB). With the default worker count, `pnpm check` ran out of memory on an 8 GB machine.

## 2026-12-09 – Quotes and approvals

- Quotes and approvals module (docs/fsd.md, quotes and approvals). Migrations 0024 (money helpers) and 0025 (tables, rules, functions, owner views). Tables: `quote`, `quote_line`, `approval`, `approval_evidence`. Users can only read them (office: admin and dispatcher in their tenant). Every write goes through a SECURITY DEFINER function that checks the role, the tenant and the state. All four tables are audited.
- **Price list:** no new table. The existing `service_catalog_item` and `service_price` (price per area) are used. A price-list line takes the price for the property's area, converted to the quote's currency if needed, and the line is marked as converted. A price can't be overridden on a price-list line; anything else is a free line.
- **Money:**
  - Line total = quantity (thousandths) × unit price (cents) / 1000, rounded. It is a generated column (`line_total_cents`), so the database computes it. The quote total is the sum of the lines that haven't been removed, kept up to date by a trigger.
  - Rounding is in one place per side: `divideRounded` in `@pcp/shared` and `app.round_money` in SQL. Both round half away from zero, which is half-up for the non-negative amounts used here. Tests cover the .5 cases on both sides.
  - Conversion uses the fixed rate (`app.convert_cents`, mirroring the shared helper).
  - **Provisional:** the rounding rule holds until the accountant confirms it (see the 2026-12-04 money note).
- **Contract in force:** the work order's contract, else the property's. It must be active (`contract_effective_status`) and started (`start_date` on or before today in Sarajevo). The quote's currency is the contract's, or EUR without one. With no contract in force, the limit and the emergency limit are both 0. When a quote is sent, the limits are copied onto it, converted to its currency, so later contract changes don't move a quote that is already open.
- **Routing when sent:** a quote is approved automatically (channel `auto`) when its total is at or under the limit, no line requires approval, and it doesn't replace an earlier approved quote. Otherwise it waits for a decision and the work order moves to "awaiting approval". There's one open quote per work order, enforced by a unique index. A sent quote and its lines are locked.
- **Deadline:** `deadline_at` = sent + the contract's response hours (default 48). There's no automatic expiry: a quote stays open until it's decided or withdrawn. Until notifications exist, the portal's "Ponude" list shows the reminder states: waiting, reminder due (24 h before the deadline) and overdue (alert the dispatcher).
- **Who decides:**
  - Owners use the app API (`/api/v1/quotes`, approve and reject). The owner or a member with `can_approve` on the property may decide. Repeating the same decision is accepted with no change, so retries are safe; a different decision on a decided quote is refused.
  - The office (admin or dispatcher at aal2, action `quote.recordDecision`) records decisions on three channels:
    - `phone`: an approval only up to the emergency limit.
    - `written` (email, WhatsApp or SMS): no upper limit. It needs at least one evidence file, the source, and the date and time of the owner's message, which can't be before the quote was sent or in the future.
    - `emergency`: an approval only, up to the emergency limit, with a reason. The owner is informed later: for now the decision shows in the quote history, and a notification comes with that module.
  - For phone and written decisions, the office picks who gave the decision: the customer's owner, or a member with `can_approve`. A member without that right, a removed member, or a member of another customer is refused (tested).
  - A rejection always needs a reason.
  - Approvals are append-only.
- **Evidence (rule 9):** a private bucket `approval-evidence` (PDF, JPEG, PNG or WebP, 10 MB), created by `pnpm storage:setup`. Files are uploaded through signed upload URLs to `{tenant}/{property}/quotes/{quote}/{id}.{ext}`, and the database checks that path. Evidence is linked to the decision when it's recorded, and from then on it can't be removed. Owners see linked evidence through `owner_approval_evidence`. Signed view URLs are made only for paths the caller's own token can read.
- **Actual cost and re-approval:** the office enters the actual cost on the work order. Re-approval is needed when the actual cost is more than 10 % above the approved total, or when a quote approved automatically ends above the contract limit it was approved under. A work order can't move to reviewed or invoiced while re-approval is pending. The way out is a replacement quote, which never goes the automatic route.
- **Withdrawing and cancelling:** the office can withdraw an open quote, with a reason. Cancelling a work order withdraws its open quotes.
- **Owner views** (`owner_quote`, `owner_quote_line`, `owner_approval`, `owner_approval_evidence`) show only sent quotes on the owner's own properties. They never show the cost price.

## 2026-12-08 – Staff management

- Staff management module (docs/fsd.md §3, AP-112). Only admins manage staff, on the "Korisnici" page. They invite a staff member (name, email, role), change roles, remove staff, and send or resend invites. Migration 0019.
- **Every database step runs with the admin's own token**, through SECURITY DEFINER functions:
  - `staff_list`: name, email, role, status and last login, for the admin's tenant only. Others get an empty list.
  - `staff_email_in_use`
  - `create_staff_profile`
  - `change_staff_role`
  - `remove_staff`

  Each function requires an admin at aal2 and takes the tenant from the caller's profile, never from the client: the forms have no tenant field, and extra fields are dropped. The audit log names the admin as the actor, unlike the service-role inserts before.
- **The service role is used only for the account calls** in `apps/portal/lib/staff/auth-admin.ts`, each after the admin's database check: create an account without a password, send the invite, delete an account whose profile failed, and ban. A test checks that it touches nothing but `auth.admin`.
- **Invite order:** check the email → create the account without a password → attach the profile → send the invite. No invite email goes out for a profile that failed. If the email fails, the staff member stays as "Bez pristupa", and "Pošalji poziv" retries it.
- **The invite link** lands on `/auth/confirm`, which verifies the `token_hash` (invites only). Next comes `/login/set-password` (12–72 characters), then the existing two-factor setup. This needs `PORTAL_URL`, the redirect allow list and a changed invite email template (`docs/runbook.md`).
- **A staff profile goes only on an account the flow has just created.** That account has no profile and no membership, has never signed in, has no confirmed email, has the same email, and was created in the last ten minutes. An email that already belongs to any account (an owner, a member, staff of any tenant) is refused before anything is created, with a localised message. A membership without a profile can't exist (the foreign key), so that check is defence in depth.
- **Technicians get no invite for now.** The account is created without a password and nothing is sent (status "Bez pristupa"). "Pošalji poziv" is disabled for them until technician access is switched on with the field app.
- **Removal takes effect at once:**
  - `app.tenant_id()` and `app.staff_role()` now read the caller's profile, which must exist, not be removed, and match the token's tenant.
  - `app.staff_role()` returns the profile's current role, so a role change also applies at once instead of after token expiry.
  - `remove_staff` soft-deletes, and the server then bans the account (100 years), so no session can be refreshed.
  - Supabase's admin API can't end another user's sessions without that user's token. The ban plus the helpers is the substitute: data access ends at once, and the token itself expires within 15 minutes.
  - Portal pages show the no-access screen once the caller's own profile is no longer visible.

  The helpers are now STABLE SECURITY DEFINER lookups: one read of `profiles` by its primary key per call. Every policy calls them as `(select app.tenant_id())`, `(select app.staff_role())` and `(select app.technician_access_enabled())` (migration 0020; the fragments are in `packages/db/src/schema/policies.ts`). Postgres then evaluates each call once per query as an InitPlan, not once per row. A test fails if a policy calls a helper bare, and another checks that a work order list plans them as InitPlans.
- **Roles change only through `change_staff_role`.** `UPDATE (role)` was revoked from `authenticated`. Nobody can change their own role or remove themselves.
- **Last admin and "active" status:** the rule counts only admins with a password and a verified TOTP factor who are neither banned nor removed (migration 0021, `app.staff_access_ready`). Opening an invite link already counts as a sign-in in Supabase, so signing in isn't enough. An admin who hasn't finished setting up can't keep a tenant running. A fresh tenant whose admins haven't set up two-factor can't demote or remove an admin until one does.
- **Statuses on Korisnici:**
  - "Aktivan": password and a verified TOTP factor.
  - "Pozvan": invited or link opened, setup not finished.
  - "Bez pristupa": not invited and never signed in. Technicians always, while technician access is off.
  - "Uklonjen": removed.
  The two-factor column follows the status, so the page no longer calls the admin API. An invite can be resent only while the account has never signed in, because Supabase refuses an invite once the link was opened.
- **Two-admin rule:** the database keeps the floor of one admin. The page shows the banner below two active admins, and the confirmation of a role change or removal warns when it would leave fewer than two. It doesn't refuse.
- **Technicians with open work orders** (draft, scheduled or in progress, assigned to them) can't be removed or moved to another role. The message says how many orders need reassigning.
- **"Password set" on Supabase (migration 0023):** Supabase's `createUser` without a password stores a random hash, so a non-empty `encrypted_password` doesn't mean the person chose one (found on dev by the E2E; until 0023 the "password" half of "active" was always true there). `create_staff_profile` records a fingerprint of the fresh account's initial hash in `app.staff_initial_password`, which no API or user can read. A password counts as set once the hash differs. Accounts not created by the invite flow (seeded with a password) count as having one.
- **Password link (migration 0022):**
  - "Pošalji link za postavljanje lozinke" is for staff who opened the invite link but never chose a password.
  - `public.request_password_link` checks with the admin's token, writes `audit_log` (`password_link_requested`) and returns the account's email from the database.
  - The server then sends Supabase's recovery email. The admin API can only generate such links, not send them, so this uses the public recovery endpoint with the anon key: no service role, and anyone could call that endpoint anyway.
  - `/auth/confirm` accepts `type=recovery` as well as `type=invite`, then the set-password page, then two-factor setup.
- **Two-factor reset:**
  - `public.authorize_mfa_reset` runs with the admin's token before any factor is deleted. It refuses a reset of one's own two-factor login, any admin who isn't active (password and verified TOTP) and other tenants. `log_mfa_reset` checks the actor's readiness again.
  - The page offers the reset only to an active admin, so the admin doing it always remains a working admin. Recovery for the last admin stays the runbook's break-glass procedure.
- **Dev seed:** `pnpm db:seed:staff` creates a dispatcher (with a password) and a technician (without one) for manual testing. It runs only with `APP_ENV=development`.

## 2026-12-08 – Visit reports

- Visit reports module (docs/fsd.md §4.1 steps 4–6, §5 E AP-44 and AP-45, §6 MA-20 to MA-22, §8). For the pilot, office staff enter reports in the portal. They use the same server-side API that the field app will use later. Owner notifications, the owner app and the field app itself come later.
- Tables (migration 0016): `meter`, `checklist_answer` and `meter_reading`, all with the base columns (rule 4), RLS and audit. `photo` gains `work_order_id` and `answer_id`; `inspection_id` becomes optional, and exactly one parent is set. The work order gains `performed_by`, `entered_by`, `entered_via` (`portal` | `field_app`), `owner_note`, `published_at`, `published_by` and `reopen_reason`.
- Meters: one row per physical meter on a property (`meter_type`, a label such as "Struja VT" or "Voda kupatilo", serial number, unit, active). A reading references `meter_id`, so the FA-26 comparison runs per meter. Office staff manage meters on the property page (`meter.manage`). Owners and members read their own property's meters; technicians read the meters of properties on their assigned orders, once technician access is on.
- Steps: scheduled → in progress (`start_work_order`; office staff choose the technician who did the visit, `performed_by`) → completed (`submit_work_order`) → reviewed (`publish_work_order_report`, "Objavi izvještaj vlasniku"). `reopen_work_order` returns a completed, unpublished order to in progress. It is office-only, needs a reason and is audited. Answers, readings and work order photos can change only while the order is in progress. Report fields on `work_order` are set only through these functions; a trigger rejects direct writes.
- Answers are ok, issue or not possible. An issue has a note, an urgency and `resolved_on_site` ("Riješeno na licu mjesta"). On submit, every issue that is not resolved on site creates one proposed intervention (a draft work order with origin finding, linked from the answer). If a resubmit (after a reopen) finds that the answer is no longer an open issue, the draft is cancelled, but only while it is still a draft.
- Submit is checked on the server: every checklist item must be answered (per room where the item says so), and every item marked photo-required must have a photo. A missing answer or photo returns 422 with the list. Meter warnings (FA-26: lower than before, or more than 3× the previous daily use) are computed on every save and again on submit, on the server, not only in the UI.
- Auto-publish (AP-45): a tenant setting, off by default, that only admins change (`set_auto_publish_clean_reports`, audited). When it is on, a submitted report is published at once only if every answer is ok and no reading has a warning. Any issue (also one resolved on site), any not possible, or any warning keeps the report for review.
- Owners never get a policy on `work_order`. They read published reports through four security-barrier views (`owner_report`, `owner_report_answer`, `owner_report_photo`, `owner_report_meter_reading`). The views list only safe columns: property, type, dates, published_at, owner note, answer result, note, urgency, resolved on site, room, item label, photos and readings. They run with the view owner's rights and filter by tenant, property membership, published and not deleted. SELECT is granted to `authenticated` only. Tests prove that an owner cannot read `description` or any other internal column, and cannot see unpublished orders. Why views instead of column privileges: a later policy or grant on `work_order` cannot leak internal fields to owners.
- Idempotent by design (rule 8). Every write endpoint gives the same success response when it is called again with the same body: the same shape and the current state, never an error. Answers and readings are upserts keyed by their client-generated ids. Photos use the client's photo id for both the storage path and the row. Start, submit, publish and reopen return the current state when the order is already past that step. Saving the same owner note again does not touch the row (0017). Saving the same reading again without `readAt` keeps its time (0018). Report reads have a stable order. The `Idempotency-Key` header is accepted but not stored; a key store comes with field app sync. Each write endpoint has a test that calls it twice.
- REST API under `/api/v1` (`work-orders/{id}/report|start|answers|meter-readings|photos|submit|owner-note|publish|reopen`, `uploads`). A bearer token creates the Supabase client with that user's token, so RLS and the function checks apply; without a bearer token, the API uses the session cookie. The caller needs a tenant, aal2 and `report.enter` or `visit.perform`. Errors map from SQLSTATE: not found 404, permission 403, wrong status 409, incomplete report 422, invalid input 400. `proxy.ts` skips `api/v1/`, so the API answers 401 and 403 as JSON instead of redirecting to the login page. Tests prove that a bearer token of another tenant, or of an owner, gets 403 or 404.
- The single service-role exception: Storage has no policies for logged-in users, so `apps/portal/lib/reports/storage.ts` uses the service role for Storage calls only. Each call runs after the user's token has passed the database checks, and only on paths the server built from ids it read with that token. There are four calls: the signed upload URL, object info and removing a rejected upload, as agreed, plus signed view links for photo rows already read through RLS. The inspection page creates its view links the same way. Nothing else of that client leaves the module, and a test scans the report code for other service-role use.
- Work order photos follow the inspection flow: they are resized in the browser, keep the EXIF capture date (`taken_at`) and are uploaded to a signed URL under `{tenant}/{property}/work-orders/{order}/{photo}.jpg`. They are then confirmed: size, type and path are checked before the row is written. A photo's `answer_id` must belong to the same work order (trigger), and the photo takes the answer's room.
- PostgREST embeds: `work_order` now has several foreign keys to `profiles`, so the technician embed must name its constraint (`profiles!work_order_technician_fk`). An unnamed embed is ambiguous and failed the detail page, list and schedule. The dev end-to-end run found this.
- Corrections after the dev end-to-end run: 0017 makes a repeated note save change nothing, and lets the service role remove a submitted report's photos for cleanup (logged-in users still cannot). 0018 keeps `read_at` on a repeated reading save.
- Signed photo view links (decided 2026-12-08): `viewUrls` takes the caller's own client, reads `photo` again with it, and signs only the paths that query returns. Any other path is left out, even when the code passes it in. A link lasts at most one hour (`maxPhotoViewSeconds`, 3600); the portal uses ten minutes. The inspection page now goes through the same helper instead of calling the service-role client itself. If the check or the signing fails, the photo shows "Fotografija trenutno nije dostupna" instead of disappearing.
- Failed lookups are visible (decided 2026-12-08): data modules throw `DataLoadError` (`lib/data/load-error.ts`) instead of logging and returning an empty list, or `null` that looks like "not found". The page then shows the localised error screen `app/error.tsx`, with retry and the error digest that matches the server log. The paginated lists (customers, properties, contracts, work orders, schedule) keep their inline "unavailable" alert. A test scans the portal so no lookup swallows an error again. The trigger was the work order form: when its technician lookup failed, the select showed only "Bez tehničara".
- Dev test data: the development project keeps a second tenant, "E2E drugi tenant (test, ne brisati)", for the cross-tenant checks. Its admin `e2e-second-tenant-admin@example.com` has a random password and is banned, so nobody can log in as it. It exists only because the last-admin guard keeps a tenant from losing its last admin. The end-to-end script creates and removes every other test row and user. See `docs/runbook.md`, "Development project: the second test tenant".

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
- Monthly visits (AP-40): `public.generate_monthly_visits(month, tenant)` creates the package's visits per month as drafts for every contract that runs in the month (active, or ended within it), with the package's template or the default visit template. It is idempotent through a unique key on (contract, month, visit number) that also covers cancelled and deleted visits, so they are never recreated. Every month a contract touches gets all its visits (pro-rata comes with AP-34; changed 2026-12-17: in the month a contract ends, only the visits up to its end date, see "Scheduled jobs"). Only this month or later. Office staff run it for their tenant from the schedule ("Generiši posjete za <mjesec>"); the service role or the owner (a future monthly job, on the 20th: the scheduled jobs module, decided 2026-12-15, `docs/open-questions.md`) for one tenant or all. It runs as the caller, so RLS still applies to office staff.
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
- Ending: the end date is the contract's last day. An end date in the past sets the status to `ended` at once. One that passes later is derived by `app.contract_effective_status` in SQL and `effectiveContractStatus` in `@pcp/shared` until a daily job exists (open question; the scheduled jobs module, decided 2026-12-15).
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
