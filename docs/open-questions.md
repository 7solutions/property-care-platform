# Open questions

Questions that must be answered before or during development. Add new ones at the end; mark answered ones with the decision and date.

- [ ] Fiscalization: how must the company in Republika Srpska issue invoices for services to customers abroad? Does the platform issue invoices or does the existing accounting program? (accountant)
- [ ] Card payment provider that accepts a company from BiH and customers from the EU.
- [ ] Which sensors and gateway are the standard kit (decides the first integration)?
- [ ] May a dispatcher record a phone approval without confirmation in the app, and up to what amount?
- [ ] Owner response deadline for a quote and the emergency amount allowed without approval (default in the contract).
- [ ] Do the portal and the field app also need Cyrillic?
- [ ] Who is on call at night and at weekends in the first year?
- [ ] Final product name, brand and domain ("Pazikuća" is the working name).
- [ ] Rounding rule for EUR/BAM conversion: half away from zero to the cent is implemented in `@pcp/shared`; confirm or correct before billing. (accountant)
- [x] **Blocking for production:** two-factor login (TOTP) for the portal (docs/fsd.md §9, AP-112). Done in `feature/portal-2fa` (2026-12-07): enrollment on first login, a code at every login, aal2 required by the portal and by the database for staff, admin reset with audit log. See `docs/decisions.md`.
- [ ] Account lockout after 10 failed logins (§9): Supabase only rate-limits sign-in attempts. Is rate limiting enough, or do we build a lockout (counter per account, unlock by admin or after a time)? Until decided, the portal relies on Supabase rate limiting.
- [ ] Refresh tokens "bound to the device, revocable" (§9): Supabase refresh tokens are revocable (sign-out, admin) but not bound to a device. Acceptable, or is device binding required?
- [ ] Which customer data may a technician see (address, access, contacts of the properties they visit)? RLS currently gives technicians no access to customers; to be defined with work orders.
- [ ] Last admin loses their authenticator: nobody in the portal can reset them (an admin cannot reset themselves). Proposal: every tenant keeps at least two admins, plus a documented break-glass procedure where the operator deletes the factor with the Supabase admin API and records it with `public.log_mfa_reset`. Acceptable?
- [ ] Backup for a lost phone: Supabase TOTP has no backup codes. Should users be able to add a second authenticator (Supabase allows several), or is the admin reset enough?
- [ ] Technicians need aal2 for staff access in the database too. Today they have no staff-based access, so nothing changes; once technicians get data through the staff role (work orders), the mobile app needs two-factor login first, or that rule is revisited. Which one?
- [ ] Technicians will need a property's access details (key, code, neighbour) on site, but only for properties on their assigned work orders, and only while the order is open? Until work orders exist, access details are visible to office staff only (since 2026-12-07, migration 0009). To be settled with work orders, enforced in RLS through the assignment.
- [ ] Photo uploads that are started but never confirmed (browser closed between the upload and the confirm step) leave an object in Storage without a database row. Proposal: a scheduled cleanup removes objects under `property-photos` older than a day that no `photo` row references. Acceptable, and when (with the alarm worker's scheduler, or earlier)? **Decided 2026-12-07:** yes, a daily job removes objects older than a day without a `photo` row. It will be built together with the first scheduled jobs; this stays open until then.
- [x] Corrections to a completed initial inspection: admin-only addenda (text, author, date) below the locked inspection, the original unchanged. Done in `feature/properties-and-inspection` (2026-12-07). See `docs/decisions.md`.
- [x] Owners see the initial inspection once it is completed, including its photos. Should the owner app show it at once, or only after the office has reviewed it (e.g. a separate "shared with owner" step)? **Answered 2026-12-07:** at once. The office completes the initial inspection itself, so completing it is the review, and RLS already lets owners read it from then on. Regular visit reports will get the "reviewed / publish" step from §4.1 when work orders arrive.
