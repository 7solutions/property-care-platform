# Technical decisions

Short notes on decisions: what, why, date. Newest first.

## 2026-12-04 – Stack

- One language for everything: TypeScript.
- Admin portal and API in one Next.js app; mobile apps in Expo (React Native) with shared types.
- PostgreSQL on Supabase (EU, Frankfurt) for relational data, auth, file storage, realtime and row-level security. Firebase was rejected because reporting, billing and relations between customers, contracts and work orders are much simpler in SQL.
- Drizzle ORM for typed queries and migrations.
- Offline field app: PowerSync or expo-sqlite with custom sync (to be decided when the field app module starts).
- Separate Node.js worker for sensor events so portal load never delays alarms.
- Monorepo with pnpm workspaces.
- Alternative considered: separate NestJS backend. Cleaner separation but roughly twice the code; may be revisited if the API grows beyond what Next.js route handlers handle well.
