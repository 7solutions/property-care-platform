-- Minimal stand-ins for what Supabase provides, so migrations and RLS run in PGlite.
-- Mirrors Supabase: roles, auth.users, auth.uid() and auth.jwt().
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;

create schema auth;
-- The columns of Supabase's auth.users that the app reads (staff status, last-admin rule).
create table auth.users (
  id uuid primary key,
  email text,
  created_at timestamptz default now(),
  invited_at timestamptz,
  email_confirmed_at timestamptz,
  last_sign_in_at timestamptz,
  banned_until timestamptz
);

create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
-- Default privileges on new public tables differ between Supabase projects; the harness
-- adds them (see supabaseDefaults in harness.ts).
