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

## How to work

- Build **one module at a time**, in this order unless told otherwise: auth and roles → customers and properties → contracts and packages → work orders and schedule → visit reports → quotes and approvals → field app (offline) → sensors and alarms → billing.
- Finish a module end to end (schema, API, UI, tests) before starting the next.
- Use a branch per module (`feature/<module>`), small commits, and a pull request into `main`. `main` must always build and pass tests.
- Write tests for permissions and money calculations first; they are the most expensive bugs.
- When something in `docs/fsd.md` is unclear or missing, write the question in `docs/open-questions.md` and ask, rather than inventing behaviour.
- Keep `docs/decisions.md` updated with short notes on technical decisions (what, why, date).

## Commands

To be filled in once the workspace is scaffolded (install, dev, test, lint, migrate, seed).
