# Runbook

Procedures for the people who run the platform (operator, admins). Each one says when to use it, who may carry it out, and the steps. Never run any of this against production without the tenant's written request, and never paste keys or tokens into tickets, chats or this file.

## Admins per tenant

Every tenant keeps **at least two active admins** (decided 2026-12-07, see `docs/open-questions.md`). An admin who loses their authenticator is reset by another admin on `/users` in the portal (written to `audit_log`). Only an active admin (password and verified TOTP) can reset someone, and never themselves, so the admin doing it always remains a working admin. The database checks this before any factor is deleted (`public.authorize_mfa_reset`, decided 2026-12-08). The database itself guarantees only one active admin per tenant (the last admin cannot be demoted or deleted); keeping a second one is the tenant's responsibility, checked when a tenant is set up.

## Break-glass: reset an admin's two-factor login when no other admin can

**When:** an admin has lost their authenticator, and no other admin of the same tenant can reset them in the portal (for example, the second admin has also lost access, or is unreachable for an urgent case).

**Who:** the platform operator, with access to the project's service role key (from the password manager, never from the repository). Two people: one carries out the steps, the other checks them.

**Before you start:**

1. Confirm the person's identity by a channel already on record (phone number in their profile, in person). An email asking for a reset is not enough.
2. Get the approval of another active admin of the same tenant (in writing, e.g. a signed email). That admin is recorded as the actor in the audit log. If the tenant has no other active admin, stop: the audit function refuses, and the tenant must first restore a second admin (see below).
3. Note the target's profile id and the approving admin's profile id (Supabase dashboard, Table Editor, `profiles`).

**Steps** (from a trusted machine, with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` of the right project in the environment, not in a file in the repository):

1. List the target's factors with the Supabase admin API: `auth.admin.mfa.listFactors({ userId: <target profile id> })`.
2. Delete each factor: `auth.admin.mfa.deleteFactor({ id: <factor id>, userId: <target profile id> })`. Note the ids of the factors actually deleted.
3. Record the reset: call `public.log_mfa_reset` with the service role, e.g. `rpc("log_mfa_reset", { p_target_profile_id: <target>, p_actor_id: <approving admin>, p_factor_ids: [<deleted factor ids>] })`. The function checks that the actor is an active admin of the target's tenant (password and verified TOTP) and not the target, and writes the reset to `audit_log`.
4. Tell the person to log in: they will be asked to set up a new authenticator. Their existing sessions drop to aal1 at the next token refresh (at most the JWT expiry, 15 minutes).
5. Keep the approval, the identity check and the time of the reset in the operator log.

**Never:** edit the `auth` schema by hand, delete the user, or skip step 3. If step 3 fails after factors were deleted, retry it with the same factor ids; if it keeps failing, record the reset in the operator log and fix the cause before closing the case.

**A tenant with only one admin left:** the operator must not reset that admin alone, because `log_mfa_reset` will not accept the target as their own actor. The tenant first names a second admin (created by the operator through the admin API and `profiles`, with the tenant's written request); that admin logs in, sets up their own authenticator, and resets the first one in the portal.

## Development project: the second test tenant

The development Supabase project (never production) keeps a second tenant, **"E2E drugi tenant (test, ne brisati)"**, for the cross-tenant checks of the end-to-end runs: a token of another tenant must get 403 or 404, and its rows must stay invisible.

- **Its only admin**, `e2e-second-tenant-admin@example.com`, is a locked anchor. It has a random password that nobody knows and is banned, so nobody can log in as it. It exists only because every tenant must keep an admin (the last-admin guard), so the tenant can't be left without one.
- **The end-to-end scripts** create their own users in it (for example a dispatcher and a technician) and delete them at the end of each run. Nothing else should be in it.
- **Don't delete the tenant or its anchor admin.** A script recreates the tenant if it's missing, but deleting the anchor admin by hand gets around the last-admin guard. If dev ever has to be reset, delete the anchor through the admin API together with the tenant, never by editing the `auth` schema.
- **Leftovers after a failed run** (users `reports-e2e-*@example.com` and `visit-e2e-*@example.com`, properties named "E2E Kuća Izvještaj …", checklists named "E2E Izvještaj …", customers named "E2E Izvještaji …") are removed with the service role in this order. First photos (and their Storage objects), meter readings, urgent finding alerts (`field_alert`), checklist answers and work orders. Then the checklist template, meters, rooms and the property, then customer members and the customer. Finally, delete the users through the admin API (`auth.admin.deleteUser`), never in the `auth` schema. Only with `APP_ENV=development`.
- **In production** there is no test tenant and no test user. End-to-end runs never point at production.

## End-to-end run of the field app visit (development project)

`pnpm e2e:field-visit` (script: `apps/mobile/e2e/visit.e2e.mts`) runs a whole visit through the app's own code (local store, queue, API client) against the development project and a running portal. Requirements: `APP_ENV=development` in the root `.env.local` (the script refuses anything else), migrations applied, the portal running with the current code (`pnpm --filter @pcp/portal dev`, http://localhost:3000; another address with `E2E_PORTAL=http://…`). Restart the portal after switching branches.

It creates its own dispatcher and two technicians (`visit-e2e-*@example.com`), a customer, two properties, rooms, meters, temporary checklist templates of type "intervention" and work orders in the development tenant. It prints one PASS or FAIL line per check, then removes everything it made, Storage objects and the test users' Idempotency-Key rows included (audit rows stay, among them the audit row of each removed photo).

Since field app PR 3a it also checks the sync server: the same visit sent once through the single endpoints and once as a `POST /api/v1/sync` batch (the same rows and the same answers), a repeated key (the stored answer), a key reused with another body (422), removing a photo (soft delete, audited, the reading loses it, submit asks again), the batch's skip rule, reason codes, and `GET /api/v1/sync` (versions, details without access details, a cancelled held order). Since field app PR 3b it also runs the app's own order sync against the server: the first fill of the copy (no access details), an office change noticed, removing an item photo and a meter photo (soft delete, the reading loses its photo), an order taken away and assigned back (blocked, then unblocked and sent), and a cancelled order (blocked as cancelled, then discarded). Since field app PR 4 it also checks the office phone (an admin sets it, `GET /api/v1/me` returns it; the development tenant's own value is put back afterwards), the last visits (`GET /api/v1/work-orders/{id}/history`, kept on the phone; another technician gets 404), and an urgent finding: the alert raised by "Hitno", the technician's call recorded on it, the office's list (`GET /api/v1/field-alerts`, refused to a technician), "Preuzeto" and the audit rows. It creates a temporary admin too. The migrations up to 0032 must be applied. The last line is `ALL PASSED` or the number of failures, and the exit code is 0 or 1. If a run is interrupted, remove the leftovers as described under "Leftovers after a failed run" above.

## Development project: the quotes test tenant

Approvals are append-only, even for the table owner, so an end-to-end run can't delete the quotes and approvals it creates, or the people and work orders they point to. The quotes end-to-end run therefore works in its own tenant on the development project, **"E2E ponude (test, ne brisati)"** (created 2026-12-09):

- **Fixed test users** `quotes-e2e-admin`, `-dispatcher`, `-owner`, `-member-approver` and `-member-viewer` (`@example.com`). Each run gives them a new random password that nobody keeps, and deletes and re-enrols their TOTP factors through the admin API.
- **Fixtures** are created once and reused: an area, a package, two price-list items (one priced in BAM), a customer with the three members, a property, and an active contract with the default limits.
- **Each run adds** about ten work orders with their quotes, approvals and one evidence file in `approval-evidence`. They stay, as approvals must. The run deletes its temporary dispatcher in the main tenant (used for the cross-tenant checks).
- **Don't delete this tenant or its rows by hand.** If dev is ever reset, the tenant goes with it. Production has no such tenant.

## Staff invites: Supabase settings (once per project)

Admins invite admins, dispatchers and technicians on the "Korisnici" page. The invite email comes from Supabase Auth, and its link has to reach the portal's `/auth/confirm` route. That route checks the token and starts the session; the new staff member then chooses a password and sets up two-factor login. Technicians do the same on the web, then sign in to the field app (see "Technician onboarding" below).

In each Supabase project (development, staging, production):

1. **Portal address.** Set `PORTAL_URL` in the environment (for example `http://localhost:3000` in development, the real https address in production). Without it the portal creates the staff member but sends no invite, and the admin is told.
2. **Redirect allow list.** In the dashboard, open Authentication > URL Configuration. Set Site URL to the portal address, and add `<PORTAL_URL>/auth/confirm` under Redirect URLs. Supabase refuses links to any address not on this list.
3. **Invite email template.** In the dashboard, open Authentication > Emails > Invite user. Replace the link with:

   ```html
   <a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite">Prihvati pozivnicu</a>
   ```

   The default template links to Supabase's own verify page, which passes the session in the URL fragment, where the portal's server can't read it. The portal sends `redirectTo = <PORTAL_URL>/auth/confirm`. Write the template text in Bosnian, with German and English below it, until templates per language exist (AP-114).
4. **Email sending.** Supabase's built-in email delivers only to the project's team members and only a few emails per hour. Before the pilot, a custom SMTP provider (EU) must be set up under Authentication > Emails > SMTP Settings. This is open in `docs/open-questions.md`.
5. **Password link template.** In the dashboard, open Authentication > Emails > Reset password. Replace the link with:

   ```html
   <a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">Postavi lozinku</a>
   ```

   The portal sends this email from "Pošalji link za postavljanje lozinke" on Korisnici. The button is offered for staff who opened the invite link but never chose a password; Supabase refuses a second invite to such an account. The link lands on `/auth/confirm`, then the password page, then two-factor setup. A used or invalid link shows a message on the login page. Supabase lets one such email go to the same address per minute.
6. **Check:** invite yourself (your own address) as a dispatcher. Open the link, set a password, and set up two-factor login. The "Korisnici" page should then show you as "Aktivan".

**Removing staff** soft-deletes the profile and bans the account. Data access ends at once, because the database helpers read the profile. A session can't be refreshed after the ban, and the access token runs out within 15 minutes. If the ban fails, the portal says so: ban the account by hand in the dashboard (Authentication > Users > the user > Ban user). Never edit the `auth` schema.

**Development staff for manual testing:** fill in `SEED_DISPATCHER_*` and `SEED_TECHNICIAN_*` in `.env.local`, then run `pnpm db:seed:staff`. It creates a dispatcher (logs in with that password, then sets up two-factor login) and a technician, in the development tenant. With `SEED_TECHNICIAN_PASSWORD` set, the technician can log in to the portal too and set up two-factor login there (for the field app); without it, the technician has no password and waits for an invite. The seed never changes an existing account: to give an existing seeded technician a password, use "Pošalji link za postavljanje lozinke" on Korisnici. It runs only with `APP_ENV=development`.

## Storage buckets (once per project, and after a module adds a bucket)

Photos and approval evidence live in private Storage buckets: `property-photos` and `approval-evidence` (added with quotes and approvals, 2026-12-09). Run `pnpm storage:setup` with that project's `.env.local`. It creates or updates both buckets through the Storage admin API, it is idempotent, and it refuses `APP_ENV=production`. For production the operator runs the same script from a machine set up for production, under the release procedure. Never create buckets or policies in the `storage` schema by hand.

**Check:** in the dashboard, open Storage. Both buckets are there and marked private. On a work order, record a written approval and attach a screenshot: the upload succeeds, and the file opens from the quote history.

**Approval evidence** can't be deleted once it is linked to a decision: it is the owner's record. Evidence uploaded but not yet used for a decision can be removed on the work order.

## Technician onboarding (field app)

1. An admin creates the technician on Korisnici and sends the invite (the same settings as "Staff invites" above).
2. The technician opens the invite link, ideally on the phone they will work with, sets a password, and sets up two-factor login on `/login/enroll`. On a phone, "Otvori u aplikaciji za autentifikaciju" adds the account to the authenticator app without scanning; on a computer, they scan the QR code with the phone. Any TOTP app works (Google Authenticator, Microsoft Authenticator, Aegis, 1Password, …).
3. The portal then shows "Postavljanje završeno – prijavite se u aplikaciji". Technicians can't use the portal beyond that page.
4. In the field app they sign in with the email, the password and the six-digit code. Korisnici shows them as "Aktivan".

A lost phone: an admin resets the technician's two-factor login on Korisnici, and the technician sets it up again on the web (step 2, through the login page). Removing a technician ends their access at once, as for office staff.

## Portal opened by the computer's LAN address (development)

Next.js serves its scripts, the hot reload web socket (`/_next/hmr`) and other dev resources only to `localhost` and the hosts it is told to allow. A host that is not allowed gets the page, but the browser console shows repeated `WebSocket connection to ws://…/_next/hmr failed`, and client-side code does not run: buttons such as "Dodaj brojilo" do nothing, and forms fall back to a plain browser submit without the "Čuvanje…" state, so a second click can save twice.

- **Private LAN addresses need nothing:** in development the portal allows every private IPv4 address (`10.*.*.*`, `172.16.*.*` to `172.31.*.*`, `192.168.*.*`), so `http://192.168.88.18:3000` and `http://192.168.88.253:3000` both work, whichever the computer has today.
- **Another host name** (such as `my-pc.local`): set `DEV_ALLOWED_ORIGINS` in the root `.env.local`, without `http://` and without the port. Several are comma-separated: `DEV_ALLOWED_ORIGINS=my-pc.local,pc.lan`. Wildcards: `*.example.lan` (one label), `**.example.lan` (any depth). A bare `*` or `**` is ignored on purpose. Restart the portal dev server after changing it: the list is read when it starts.

Both are read in `apps/portal/next.config.ts` (`lib/dev-origins.ts`) only for the development server: `next build` and `APP_ENV=production` never use them.

## Field app against the development project (Expo Go, Android)

The app runs in Expo Go: every native module it uses is part of Expo Go (location, camera, image resizing, files, SQLite, network state and local notifications included). Sending in the background (field app PR 3b) is tested in a development build ("Field app development build (EAS)", below); in Expo Go the app sends in the foreground and when the connection returns. Expo Go shows its own texts in the permission dialogs; ours (in `app.json`) appear only in a development or store build. It is a phone app only (`platforms` in `app.json` is iOS and Android); there is no web version to open at `localhost:8081`.

**Which IP address:** the computer's address changes with the network (Wi-Fi or cable, home or office). Metro prints it when it starts, `› Metro waiting on exp://192.168.88.18:8081`: the part between `exp://` and `:8081` is the address the phone already reaches. With `EXPO_PUBLIC_API_URL` left empty, the app (in development only) calls the portal at that same address, port 3000, so nothing needs editing when the address changes. Set `EXPO_PUBLIC_API_URL` only for another portal or the tunnel (step 5); then it must be an address the phone reaches. Do not copy an address from these docs or from an earlier session.

1. **Phone:** install Expo Go from the Play Store. The phone and the computer must be on the same Wi-Fi (or use the tunnel, step 5).
2. **Portal on the network:** the app calls the portal's API, so start the portal on the computer with `pnpm --filter @pcp/portal dev`. Next.js listens on every network interface and prints a "Network" address, such as `http://192.168.1.20:3000`; it must have the same IP as Metro's `exp://` line (above) and port 3000 (if Next.js says port 3000 is in use and picks 3001, another portal is already running: use that one or stop it). On Windows, allow Node.js through the firewall for private networks when asked (or allow inbound TCP port 3000). Check from the phone's browser that `http://<that address>/login` opens. The portal itself also works at that address ("Portal opened by the computer's LAN address", above).
3. **App settings:** copy `apps/mobile/.env.example` to `apps/mobile/.env.local` and fill in:
   - `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`: the same values as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the root `.env.local` (public values; they end up in the app bundle).
   - `EXPO_PUBLIC_API_URL`: leave it empty. In development the app then uses `http://<Metro's address>:3000` and prints it at start (`[api] http://192.168.88.18:3000 (Metro's address)`). Set it, without a trailing slash, only for a portal elsewhere or with the tunnel (step 5). A release build always needs it.
   These values are written into the bundle when Metro builds it. After changing them, stop Metro (Ctrl+C) and start it with a clear cache: `pnpm --filter @pcp/mobile exec expo start --clear`. Then close the app in Expo Go (swipe it away) and scan the QR code again.
4. **A technician on dev:** either invite one (above), or set `SEED_TECHNICIAN_EMAIL` and `SEED_TECHNICIAN_PASSWORD` in the root `.env.local` and run `pnpm db:seed:staff`. Then log in to the portal once as the technician (`http://localhost:3000/login`) and set up two-factor login. Give the technician work orders on the schedule (today or the next 7 days) to see something in "Moji nalozi".
5. **Start the app:** `pnpm --filter @pcp/mobile dev`, then scan the QR code with Expo Go (or the camera). If the phone can't reach the computer, stop it and run `pnpm --filter @pcp/mobile exec expo start --tunnel` (Expo installs `@expo/ngrok` on first use and asks first). The tunnel serves only the app's JavaScript, so the app cannot take the API from Metro's address: set `EXPO_PUBLIC_API_URL` to an address the phone reaches (without it the app says which value is missing).
6. **When the app says "no connection" but the phone's browser opens the portal:** look at the Metro terminal. In development the app prints `[api] http://…` at start, with "(Metro's address)" when it took the address from Metro (or a warning when a set `EXPO_PUBLIC_API_URL` points at another LAN address than Metro, or at `localhost`, which on the phone is the phone itself), and one line for every failed request: `[api] GET <URL> failed: <kind> (<status>): <message> [<underlying error>]`. `offline` with `TypeError: Network request failed` means the phone never reached that URL (wrong IP, firewall, another network); `timeout` means no answer within 15 seconds; `server` is an HTTP 5xx from the portal, whose terminal then shows the cause; `invalidResponse` names the fields that did not match. The order screens say "no connection" only for `offline` and `timeout`, the login only for `offline` (a timeout and server trouble have their own messages). Plain HTTP to the LAN address is fine in Expo Go (it loads the bundle from Metro over HTTP too); a development or store build will call the API over HTTPS.
7. **What to check:** the login (wrong password, wrong code, a dispatcher refused), "Moji nalozi" (sections, pull to refresh, the warning with Wi-Fi off), the order detail (navigation opens Google Maps, "Prikaži podatke za pristup" shows the details and calling the neighbour opens the dialer), the profile (sign out). Every access-details view appears in `audit_log` (action `read`).
8. **After pulling new code, restart the portal.** If the portal dev server was already running when the branch changed, it can keep serving the old API (Turbopack did not pick up a branch switch in a 2026-12-13 run). Restart it with Ctrl+C and `pnpm --filter @pcp/portal dev`.
9. **The visit (field app PR 2):** the order needs a checklist (from a checklist template), a few rooms and a meter. The meter warning needs readings from earlier completed visits.
   - **Start** next to the property, and then again 200 m or more away (the warning, "Ipak započni"), with location off (the "no position" warning).
   - **Checklist:** "U redu", "Problem" (the note is required, then urgency and "Riješeno na licu mjesta"), and "Nije moguće provjeriti". Add photos to an answered item. A photo-required item without a photo is listed under "Završi posjetu".
   - **Meters:** a value lower than the last one ("Stanje je manje…"), a much higher one ("Potrošnja je neuobičajeno visoka…"). The meter photo is required: a reading without one shows "Fotografija brojila je obavezna." and is listed under "Završi posjetu" ("Fotografija brojila: …").
   - **Offline (airplane mode):** answers and photos are saved and the banner says "Čeka na slanje". Close the app (swipe it away), open it again: everything is still there. Turn the network back on: the banner disappears.
   - **Sign-out with unsent data** is blocked ("Imate neposlane podatke…", "Pošalji ponovo").
   - **Send:** the report appears in the portal (`/work-orders/<id>/report`), photos with position, and an issue becomes a draft intervention.
   - **Reassigned while offline:** start a visit in airplane mode, then reassign the order in the portal. Turn the network on: "Nalog više nije dodijeljen vama – pozovite kancelariju", and the data stays on the phone.
10. **Offline orders and conflicts (field app PR 3b):**
   - **The copy of the orders:** open "Moji nalozi" once online, then turn on airplane mode and close and reopen the app. The list and the order details still open, with "Nema veze. Prikazani su nalozi sačuvani na telefonu (ažurirano …)". "Prikaži podatke za pristup" needs the connection (never stored).
   - **Sending when the connection returns:** answer something in airplane mode, then turn the network on with the app open. The banner "Čeka na slanje" goes away within seconds, without pull to refresh.
   - **The office changes an order:** in the portal, change the time window, the description or the priority of an order on the phone. On the next sync (pull to refresh, or bring the app to the front) a notification "Kancelarija je promijenila nalog: <objekat>" appears (allow notifications when asked) and the order detail shows the banner until "U redu". Tapping the notification opens the order.
   - **Assigned back:** after the "Reassigned while offline" check above, assign the order back to the technician in the portal. On the next sync the banner goes and the waiting changes are sent.
   - **Cancelled:** start a visit in airplane mode, cancel the order in the portal, then turn the network on. The order says "Nalog je otkazan…" with "Odbaci lokalne podatke"; after the confirmation the visit's data is gone from the phone.
   - **Removing a photo:** before "Završi posjetu", tap "Ukloni" under a photo and confirm. It disappears; in the portal's report it is gone after the next send. A removed meter photo makes the reading ask for a new one.
   - **A refused change:** the reason is shown in the app's language (for example "Stavka više nije na kontrolnoj listi."), never the server's English message.

11. **Urgent findings, office phone, last visits, access details (field app PR 4):**
   - **Office phone:** as an admin, set it in the portal under Postavke > Teren (a wrong number is refused; a dispatcher sees it without the save button). In the app, "Pozovi kancelariju" on the order detail and the profile opens the dialer with it (a changed number arrives within 30 minutes, or after signing in again). Without a number, the app says so.
   - **Urgent finding:** in a visit, mark an issue "Hitno". The prompt "Hitan nalaz – odmah pozovite kancelariju" appears; "Pozovi kancelariju" opens the dialer. The item keeps a red banner with the button. In the portal, within 30 s, a red banner on every page counts the open urgent findings, and the dashboard lists it under "Hitni nalazi" with the time of the technician's call. "Preuzeto" removes it. "Visoko" or "Normalno" raise nothing.
   - **Urgency levels:** "Hitno" is the red choice (the third); "Visoko" raises no alert and no prompt (as decided). The line under the choices says so.
   - **Last visits:** the order detail of an open order shows "Prethodne posjete" of the property (published reports only, findings and readings, no prices or names), also in airplane mode once loaded.
   - **Access details:** after "Prikaži podatke za pristup", they are hidden again after 10 minutes, when the app goes to the background (home button, app switcher), and when the order is no longer open; the app then says so.

12. **Quick saves (fix of 2026-12-16, "database is locked"):** on an order with many checklist items, tap "U redu" on item after item as fast as you can, also with pull to refresh at the same time, and then in airplane mode. No red toast appears; after closing and reopening the visit, every answer is there, and "Čeka na slanje" goes away once online. If a save ever fails, the app says "Promjena nije sačuvana" with "Pokušaj ponovo".

## Field app development build (EAS)

A development build is the app with its own native code and our texts in the permission dialogs, installed like a normal app; Metro still serves the JavaScript, as with Expo Go. It is needed to test sending in the background, and later for store builds. The profiles are in `apps/mobile/eas.json` (`development`: development client, internal distribution, an APK for Android). Run the commands in `apps/mobile`.

1. **Expo account (once):** create one at expo.dev (the owner's account or the company's, not a personal one of a developer who may leave). Log in on the computer: `pnpm dlx eas-cli@latest login` (check with `pnpm dlx eas-cli@latest whoami`).
2. **Link the project (once):** `pnpm dlx eas-cli@latest init` creates the project on expo.dev and writes its id into `app.json` (`extra.eas.projectId`, not a secret). Commit that change on a branch.
3. **Build for Android:** `pnpm dlx eas-cli@latest build --profile development --platform android`. The Android package name is `com.sevensolutions.pcp.field` (`android.package` in `app.json`, decided 2026-12-15). The first time, EAS offers to create the signing keystore: let EAS create and keep it. The build runs in Expo's cloud and takes 10–20 minutes.
4. **Install:** open the link the build prints (or its QR code) on the phone and install the APK (allow installing from that source when Android asks). Expo Go can stay installed next to it.
5. **Run:** `pnpm --filter @pcp/mobile dev`, then open the development build (not Expo Go) and pick the computer's Metro address, or scan the QR code with the build. `apps/mobile/.env.local` and the portal on the network are the same as for Expo Go (above).
6. **Background sending:** answer something in airplane mode, close the app (home button, do not swipe it away), turn the network on and wait. Android runs the task at most every 15 minutes and when it suits the system (battery, Doze), so it can take longer. To force a run while testing, open the app in the foreground once: it sends at once anyway.
7. **New native modules** (a package with native code added later) need a new build: repeat step 3.


### Moving the Expo project to the company's organization

The project should belong to the company's Expo organization, not to a person's account, before the Firebase and push setup (field app push, PR B).

1. **Organization:** at expo.dev, create the organization (account menu > "Create organization"), or be added to the company's one. You must be an **Owner or Admin** of the organization to move a project into it, and an owner of the project's current account.
2. **Transfer:** expo.dev > the project `property-care` > Project settings > "Transfer project" > pick the organization. The project keeps its id (`extra.eas.projectId` in `apps/mobile/app.json` stays `1b09aa90-…`) and its slug (`property-care`). Its builds, update channels, EAS environment variables and the Android keystore move with it.
3. **app.json:** change `"owner"` from the personal account (`mladen1978`) to the organization's account name, on a branch, and commit it. Nothing else in `app.json` changes. Without this change `eas build` refuses, because the owner in the config no longer matches the project.
4. **Check:** in `apps/mobile`, `pnpm dlx eas-cli@latest whoami` (your user, with the organization listed) and `pnpm dlx eas-cli@latest project:info` (the full name `@<organization>/property-care` and the same id).
5. **What does not move:** access tokens made for the personal account (e.g. `EXPO_TOKEN` in a CI) stay with that account. Create new ones in the organization (Organization settings > Access tokens) and replace them where they are used. The installed development build keeps working; the next build is made under the organization.

## Technician profile and password (field app)

Since migration 0034 (decided 2026-12-17) the technician changes their own name, phone, app language and notification setting on the app's "Profil" screen, and their password under "Promijeni lozinku". Role, tenant, e-mail, removal and assignments stay with the office: the database refuses any direct profile write by a user.

- **Password change:** the API checks the current password with Supabase Auth, sets the new one (at least 12 characters; Supabase's own password rules apply too) and signs the user out on all other devices; this phone stays signed in. Five wrong attempts in 15 minutes block further attempts for the rest of the 15 minutes ("Previše pokušaja"). Every change is in the audit log (`password_changed`, never the password). Supabase setting: leave "Secure password change" (Authentication > Sign In / Providers > Email) **off** in every project. The API checks the current password itself; with the setting on, Supabase would refuse changes from sessions older than 24 hours and the app would say the server is unavailable.
- **A technician who forgot the password:** as before, the office sends a password reset from the portal (Osoblje). The app has no "forgot password" link.
- **Language:** "Jezik uređaja" follows the phone's language; bs, de or en fix it. The choice is kept on the server, so it follows the technician to another phone.
- **Notifications off:** the app shows no notices about office changes. With push (PR B) the server will send none either.
- **Offline:** a profile change waits on the phone and goes with the next sync; the password needs a connection.

### End-to-end run (development project)

`pnpm e2e:profile` (script: `apps/mobile/e2e/profile.e2e.mts`) needs `APP_ENV=development`, migration 0034 applied and the portal running with the current code (as for `pnpm e2e:field-visit`). It creates one technician (`profile-e2e-*@example.com`) with two-factor login and checks: saving through the app's profile service, the audit of name and phone, a change made offline sent later, the Idempotency-Key, every direct profile write refused by the database, and the password change (a wrong current password, a second device signed out, the old password refused, the audit, the limit of 5 failures). It then deletes the user (its attempts and keys go with it). The last line is `ALL PASSED` or the number of failures.

## Push notifications (field app)

Since migration 0035 (decided 2026-12-17) the server sends push messages to technicians: a new order, a new time window, an order taken away, an order cancelled. The pieces are:
- the outbox `push_message`, written by a trigger on `work_order`;
- the Edge Function `push-send`, started by pg_cron every 30 seconds;
- Expo's push service, which delivers through Firebase Cloud Messaging (Android).

### Once per Expo project (done for `@pazikuca/property-care`)
1. **Firebase:** a Firebase project with the Android app `com.sevensolutions.pcp.field`. Its `google-services.json` stays out of git (`.gitignore`). Keep a copy in `apps/mobile/` for local builds.
2. **FCM V1 key in EAS:** expo.dev > the project > Credentials > Android > FCM V1 service account key (the JSON from Firebase > Project settings > Service accounts). It is kept by EAS, never in the repo.
3. **EAS file variable** (in `apps/mobile`):
   `pnpm dlx eas-cli@latest env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment development --environment preview --environment production --scope project`
   - If `secret` is refused for a file, use `--visibility sensitive`.
   - `app.config.ts` passes it to the build as `android.googleServicesFile`. `eas.json` names each profile's environment.
4. **Expo access token:** organization `pazikuca` > Settings > Access tokens: a robot user (role Developer) and its token. Put it only into the root `.env.local` as `EXPO_ACCESS_TOKEN=` and run `pnpm jobs:setup`, which puts it into the Edge Function's secrets without printing it.
   - Only then turn on Project settings > "Enhanced security for push notifications". With it on and no token, Expo refuses every message.

### Development project
- `pnpm db:migrate` (0035), then `pnpm jobs:setup`. Besides the scheduled jobs, this:
  - deploys `push-send`;
  - puts `pcp_push_function_url` into Vault;
  - sets `PCP_JOBS_SECRET`, and `EXPO_ACCESS_TOKEN` when it is in `.env.local`.

  Run it again after changing the function or the token.
- After changing the texts (the `push` section of `apps/mobile/locales/*.json`), run `pnpm push:texts` and `pnpm jobs:setup`.
- **New development build** (once for push, then after native changes): in `apps/mobile`, `pnpm dlx eas-cli@latest build --profile development --platform android`, then install the APK. Expo Go has no push on Android.
- **On the phone:**
  - Sign in with the development build. Right after the code, Android 13+ asks "Allow Property Care to send you notifications?": allow it. Metro shows `[push] permission granted`, and the phone appears in `push_device` within seconds.
  - Refused at sign-in: turn on "Obavještenja" on the profile, which asks again. Blocked for good: allow notifications in the phone's settings (App info > Notifications) and switch back to the app; it registers without a new sign-in (Metro: `[push] permission given since the last look`).
  - To see the first-time dialog again: App info > Storage > Clear storage (this also signs out), or uninstall and install the APK again.
  - A technician signed in with an older build, who was never asked: the first start of the new code asks once. After that the app asks only at sign-in and on the profile.
  - Assign an order to that technician in the portal ("Raspored"). Within about a minute the phone shows "Novi nalog" with the date and time.
  - Tapping it opens the order. A new window, taking the order away or cancelling it send their own messages.
  - With "Obavještenja" off on the profile, nothing is sent.

### End-to-end run (development project)
`pnpm e2e:push` (script: `apps/mobile/e2e/push.e2e.mts`).
- **Needs:** `APP_ENV=development`, migration 0035, `pnpm jobs:setup` run with this code, and the portal running.
- **What it does:** it creates a dispatcher and a technician (`push-e2e-*@example.com`), registers a phone through the app's code and checks:
  - only the secret's hash is stored;
  - users cannot read the tables or claim messages;
  - the outbox: one "assigned", merged with a new window;
  - pg_cron's sender through pg_net and Expo;
  - "cancelled";
  - removal with the device's secret, without a session, and a renewed installation at sign-out.
- **The token it uses:**
  - Normally a fake Expo token: Expo answers DeviceNotRegistered, the sender removes the device, and the retry is skipped. The run takes about 4 minutes.
  - To deliver to a real phone, sign in on the development build first. Copy that phone's token from the Supabase dashboard (Table Editor > `push_device` > `token`) and run `E2E_PUSH_TOKEN='ExponentPushToken[…]' pnpm e2e:push`. The phone shows "Novi nalog", and the run expects "sent" with Expo's ticket.
- **Afterwards:** it removes everything it made. The last line is `ALL PASSED` or the number of failures.

### Production (and staging): setup by the operator
1. Apply migration 0035. It schedules `pcp-push-send` (every 30 seconds) and `pcp-push-receipts` (every 15 minutes) where pg_cron and pg_net exist.
2. Vault (SQL editor):
   `select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/push-send', 'pcp_push_function_url', 'Push sender Edge Function');`
   `pcp_jobs_secret` exists already (scheduled jobs).
3. Deploy the function: `pnpm dlx --allow-build=supabase supabase@3.6.0 functions deploy push-send --remote=<project-ref> --use-api --no-verify-jwt`.
4. Function secrets: `PCP_JOBS_SECRET` is already set for the jobs (the same value as Vault's `pcp_jobs_secret`). Add `EXPO_ACCESS_TOKEN` with `supabase secrets set --remote=<project-ref> --env-file=<file>`, from a file that is deleted at once, never on the command line.
5. Turn on "Enhanced security for push notifications" in the Expo project.
6. Check: assign an order to a test technician with the production build. `select status, last_error from push_message order by created_at desc limit 5;` should show `sent`.
7. Watching it: `failed` rows (`last_error`) in `push_message`. Expo's receipts remove phones that no longer exist.

## Map (OpenFreeMap, field app)

The field app shows today's orders on a map (decided 2026-12-21, map PR A): numbered markers in the suggested visit order, the office, and the technician's own position. The map is MapLibre with OpenFreeMap's Liberty style (OpenStreetMap data, OpenMapTiles schema). The portal's day map (PR B) will use the same style through its own setting.

### Provider (OpenFreeMap, read on 2026-12-21 on openfreemap.org, its terms and privacy policy)
- **No key, no account:** the public instance needs no registration or API key, allows commercial use and has no limit on map views or requests. There is nothing to create, restrict or pay for.
- **No SLA:** the service is provided as is and may change or stop without notice. The app then shows today's visit order as a list ("Mapa se nije mogla učitati…"), so a technician can still work. Before scaling, consider self-hosting or a provider with an SLA (`docs/open-questions.md`).
- **Company and data:** Hyperknot Software Kft., Hungary (Hungarian law); servers at Hetzner in Germany and Finland, Cloudflare in front. Access logs keep no IP addresses; error logs may, for 7 days (security logs up to 30). OpenFreeMap acts as an independent controller, and there is no DPA (GDPR Art. 28) for the public service. A phone sends its IP address and the tile requests (the area being viewed) to OpenFreeMap and Cloudflare, nothing about orders or customers.
- **Attribution:** "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", linked to openfreemap.org, openmaptiles.org and openstreetmap.org/copyright. The OpenMapTiles and OpenStreetMap parts are required by their licences. The app shows the three links in the map's corner (`mapAttribution` in `@pcp/shared/route`). With any other style, MapLibre's own attribution shows what the style's sources name instead.
- **Caching:** tiles stay in MapLibre's own cache on the phone. The app does not download offline areas: OpenFreeMap allows small downloads (3000 tiles, 50 MB) but bans other bulk downloading, and the list covers working offline.

### The style URL (switching provider without a code change)
- Field app: `EXPO_PUBLIC_MAP_STYLE_URL` (a MapLibre style JSON URL). Empty or unset: `https://tiles.openfreemap.org/styles/liberty`. Other OpenFreeMap styles: `…/styles/bright`, `…/styles/positron`.
  - Development: in `apps/mobile/.env.local`, then restart Metro with `--clear`.
  - EAS builds (preview, production): only if it differs from the default, in `apps/mobile`: `pnpm dlx eas-cli@latest env:create --name EXPO_PUBLIC_MAP_STYLE_URL --value <url> --visibility plaintext --environment preview --environment production --scope project`.
  - An `EXPO_PUBLIC_` value is written into the app, so it must never carry a secret. A provider that needs a key in the URL needs its own key restriction and a review before it is used.
  - The value is read when the app starts: a changed URL in EAS needs a new build or update; no new development build is needed for a different style.
- Portal (PR B): its own variable with the same default (it will be documented with PR B).
- Self-hosting later: OpenFreeMap is open source (github.com/hyperknot/openfreemap) and can serve the whole planet from our own server; "OpenFreeMap Custom" is their paid offer with an SLA. Either is a different style URL here.

### Check
- `pnpm e2e:map` (script: `apps/mobile/e2e/map.e2e.mts`; needs `APP_ENV=development`, migration 0036 and the portal running). It covers:
  - the office location: admins only, validated, audited, no direct write;
  - `/me` with the office location, and the order list with the properties' GPS;
  - today's suggested order computed by the app's code, and the "Ruta dana" link;
  - the map's style (`EXPO_PUBLIC_MAP_STYLE_URL` from `apps/mobile/.env.local`, else OpenFreeMap's Liberty) loads without a key, one vector tile over Gradiška loads, and the attribution names OpenStreetMap (and OpenMapTiles for OpenFreeMap).
  - Afterwards it puts the tenant's office location back and removes what it made.
  - If a portal dev server was running while `packages/shared` changed and `/me` lacks the office location, restart the portal (it may have kept an old module), or run against a fresh build with `E2E_PORTAL`.
- **On the phone** (development build made after map PR A; Expo Go has no MapLibre):
  1. Set the office location in the portal: Postavke > Teren > "Lokacija kancelarije" (admins; "45.1449, 17.2545" as copied from Google Maps).
  2. Give a technician three or four orders for today at properties with GPS, one without.
  3. "Moji nalozi" > "Danas": the orders are numbered in the suggested order, with the distance from the office or the previous stop. The one without GPS is last in its time and says "Bez lokacije".
  4. "Ruta dana" opens Google Maps through the open stops, from where the phone is.
  5. "Mapa": numbered markers, the office (dark dot), the phone's position (after the location permission), and "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" in the corner, each part a link. Tapping a marker opens its order.
  6. Airplane mode, then "Mapa": the ordered list with "Bez interneta se mapa ne može učitati…", never an empty screen.

## Scheduled jobs

Five jobs run inside each Supabase project on pg_cron (decided 2026-12-17, migration 0033, `docs/decisions.md`). The times are UTC.

| Job | When | What |
| --- | --- | --- |
| `contract_end` | daily 00:30 | active contracts past their end date become `ended`; their unassigned draft visits after the end date are cancelled |
| `idempotency_expiry` | daily 00:35 | deletes expired Idempotency-Key rows (30 days) and job runs older than 90 days |
| `storage_cleanup` | daily 00:45 | the Edge Function `jobs-storage-cleanup` removes unconfirmed uploads older than a day and the objects of photos removed more than 7 days ago |
| `monthly_visits` | 01:00 on days 20–31 | next month's visits as drafts with a suggested technician; the days after the 20th create nothing new |
| `quote_reminders` | every 15 minutes | records the owner reminder (24 h before the deadline) and the dispatcher alert (at the deadline) on sent quotes |

**Where to see them:** the portal, Postavke > Zakazani poslovi (admins): each job is ok, late, failed or never run, with its latest runs. The dashboard shows admins a notice when a job needs attention. In the SQL editor: `select * from job_run order by started_at desc limit 50;` (one row per tenant and run), and pg_cron's own log: `select j.jobname, d.status, d.start_time, d.return_message from cron.job_run_details d join cron.job j using (jobid) where j.jobname like 'pcp-%' order by d.start_time desc limit 20;`.

### Development project: setup (once)

Run after migration 0033 is applied (`pnpm db:migrate`), from the repo root, with `APP_ENV=development` in `.env.local`:

1. `pnpm dlx --allow-build=supabase supabase@3.6.0 login` (once per computer; opens the browser). The Supabase account must have access to the development project.
2. `pnpm jobs:setup`. It marks the database as development (`app.deployment`), checks the five `pcp-*` cron jobs, creates the Vault secrets `pcp_jobs_function_url` and `pcp_jobs_secret` if missing (the secret is random and generated by the script), deploys the Edge Function `jobs-storage-cleanup` without JWT verification, and gives the function the same secret as `PCP_JOBS_SECRET` through a temporary file that is deleted at once. No secret is printed. Safe to run again (it keeps existing secrets and deploys the current code).

**"production" in the CLI output:** the Supabase CLI prints `Target: project pazikuca-dev (<ref>) · production` (and `"environment":"production"`) on the development project too. That is only Supabase's name for a project's main branch (branching), not our environment, and nothing in our scripts reads it. What decides is ours: `APP_ENV=development` in `.env.local`, the database's own marker (`app.deployment`), and, before deploying, that `DATABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL` point at the same project (otherwise the script refuses). Check that the ref in the CLI line is the development project's.

`pnpm jobs:setup --no-deploy` does only the marking and the Vault secrets (no login needed). The script refuses a database marked anything other than development.

**Run a job now (development only):** `pnpm jobs:run <job> [--at <ISO time>]`, for example `pnpm jobs:run monthly_visits --at 2027-01-20T02:00:00Z`. It runs for every tenant of the development project, as pg_cron would at that time, and prints the runs. `pnpm jobs:run storage_cleanup` goes through pg_net and the function and waits for its runs.

### End-to-end run (development project)

`pnpm e2e:jobs` (script: `packages/db/src/jobs-e2e.ts`). It needs `pnpm jobs:setup` (the deployed function); `pnpm e2e:jobs --no-storage` checks the database jobs only.

- It creates its own tenant, "E2E jobs <tag>", with an admin, a dispatcher and a technician (`jobs-e2e-*@example.com`), and runs every database job **for that tenant only**, twice, also as if it were another day (the 20th, after a quote's deadline). The development tenants' data is not touched.
- It checks the counts of each run, the suggested technician, the cancelled and the flagged visits, the audit rows of the job, an overlapping run (skipped), who can read `job_run`, that an admin cannot run a job, and pg_cron's own latest runs.
- **Storage:** it uploads three objects, asks for the cleanup the way pg_cron does (pg_net → function → Storage API) and checks that only the removed photo's object goes. It checks that the function refuses callers without the secret. Then it calls the function once more with a 60-second age for unconfirmed uploads (accepted only because the database is marked development). **That call removes every upload without a row older than a minute in the whole development project**, which is what the nightly run does after a day. Don't run it while someone is testing photo uploads.
- At the end it deletes the tenant's rows, its Storage objects and its users, and soft-deletes the tenant (its audit rows stay). Each run leaves one soft-deleted tenant "E2E jobs <tag>"; the jobs skip deleted tenants. The last line is `ALL PASSED` or the number of failures. A failure still runs the cleanup. If the process is killed before it, soft-delete the leftover tenant in the SQL editor of the development project (`update tenant set deleted_at = now() where name like 'E2E jobs %' and deleted_at is null;`) and delete the users `jobs-e2e-*@example.com` through the admin API, never in the `auth` schema.

### Production (and staging): setup by the operator

Never with the development scripts: they refuse anything but a development database. Steps, in this order, in the project's dashboard:

1. **Apply migration 0033** with the release, as for every migration. If pg_cron and pg_net are available (Supabase: yes), the migration enables them and schedules the five `pcp-*` jobs. Check in the SQL editor: `select jobname, schedule, active from cron.job where jobname like 'pcp-%';` returns five rows. If it returns none, enable pg_cron and pg_net under Database > Extensions and run the five `cron.schedule(...)` statements from the end of `packages/db/migrations/0033_scheduled_jobs.sql` (section 10) in the SQL editor.
2. **Mark the database at once** (SQL editor): `insert into app.deployment (environment) values ('production');` (`'staging'` for staging). Check: `select app.environment();` returns `production`. A database marked production never accepts shorter cleanup ages, and no development script runs against it.
3. **Vault secrets** (SQL editor). Replace `<ref>` with the project's ref:
   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1/jobs-storage-cleanup', 'pcp_jobs_function_url', 'Storage cleanup Edge Function (scheduled jobs)');
   select vault.create_secret(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_'), 'pcp_jobs_secret', 'Shared secret between pg_cron (pg_net) and the jobs Edge Function');
   ```
   The secret is generated inside the database; nobody types it.
4. **Deploy the function** from a computer logged in with the Supabase CLI (an account with access to the production project), in the repo root on the release commit: `pnpm dlx --allow-build=supabase supabase@3.6.0 functions deploy jobs-storage-cleanup --remote=<ref> --use-api --no-verify-jwt --yes`. Without JWT verification is intended: the shared secret is the check (`supabase/config.toml`).
5. **Give the function the secret:** in the SQL editor, `select decrypted_secret from vault.decrypted_secrets where name = 'pcp_jobs_secret';`, copy the value straight into Edge Functions > Secrets as `PCP_JOBS_SECRET`, and save. Don't paste it anywhere else (tickets, chats, files), and clear the clipboard afterwards. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to the function by Supabase.
6. **Check:** in the SQL editor, `select app.request_storage_cleanup();` (the same as the nightly run: only uploads older than a day and photos removed more than 7 days ago). After a minute, `select status, counts, error from job_run where job = 'storage_cleanup' order by started_at desc limit 5;` shows `succeeded` for each tenant. The next morning, Postavke > Zakazani poslovi shows every daily job as ok.

**Pause a job** (for example during an incident): `select cron.alter_job(jobid, active := false) from cron.job where jobname = 'pcp-storage-cleanup';` (`active := true` to resume). Prefer pausing to `cron.unschedule`: the schedule comes from migration 0033 and is not created again by itself.

**Rotate the secret:** `select vault.update_secret(id, translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_')) from vault.secrets where name = 'pcp_jobs_secret';`, then repeat step 5. Until step 5 is done, the cleanup is refused (401) and shows as late; nothing is lost.

**A failed run:** `job_run.error` has the short message (no data). A tenant that fails is rolled back alone; the others still ran. The next scheduled run tries again. A run left `running` for more than an hour is marked failed (`abandoned`) by the next one.
