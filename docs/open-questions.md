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
- [ ] **Blocking for production:** two-factor login (TOTP) for the portal (docs/fsd.md §9, AP-112). Planned as the PR right after auth and roles, before any real customer data is entered.
- [ ] Account lockout after 10 failed logins (§9): Supabase only rate-limits sign-in attempts. Is rate limiting enough, or do we build a lockout (counter per account, unlock by admin or after a time)? Until decided, the portal relies on Supabase rate limiting.
- [ ] Refresh tokens "bound to the device, revocable" (§9): Supabase refresh tokens are revocable (sign-out, admin) but not bound to a device. Acceptable, or is device binding required?
- [ ] Which customer data may a technician see (address, access, contacts of the properties they visit)? RLS currently gives technicians no access to customers; to be defined with work orders.
