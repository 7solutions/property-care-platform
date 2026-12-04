# Property Care Platform

Platform for a property-care service in Bosnia and Herzegovina: scheduled visits, photo reports, sensors and alarms, repair quotes with owner approval, owner arrivals and monthly billing.

- `apps/portal` – admin portal and API (Next.js)
- `apps/mobile` – mobile app for owners and field technicians (Expo)
- `apps/alarms` – sensor event and alarm worker (Node.js)
- `packages/db` – database schema and migrations (PostgreSQL, Drizzle)
- `packages/shared` – shared types, validation and permissions
- `docs/` – functional specification, decisions and open questions

Start with `docs/fsd.md` and `CLAUDE.md`.

Private repository. Do not commit secrets; see `.env.example`.
