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
  banned_until timestamptz,
  encrypted_password varchar(255)
);

-- Supabase's MFA factors (the columns the app reads): staff status and the last-admin rule count
-- only a verified TOTP factor.
create type auth.factor_type as enum ('totp', 'webauthn', 'phone', 'recovery_code');
create type auth.factor_status as enum ('unverified', 'verified');
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  friendly_name text,
  factor_type auth.factor_type not null,
  status auth.factor_status not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  secret text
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

-- Supabase Storage's object table (the columns the scheduled cleanup reads, migration 0033).
-- Nothing in the app writes it: objects are uploaded and removed through the Storage API.
create schema storage;
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  created_at timestamptz default now()
);
