-- ==========================================================================
-- Migration 008: Password-Only Super Admin Sessions, Rate Limiting & Professor Session Repair
-- ==========================================================================
-- Run this script in Supabase Dashboard -> SQL Editor (idempotent & non-destructive).

-- ==========================================================================
-- 1. Repair & Standardize public.professor_sessions
-- ==========================================================================
create table if not exists public.professor_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  display_name text not null default '',
  entered_email text not null default '',
  identity_verified boolean not null default false,
  login_history_id uuid,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.professor_sessions
  add column if not exists token_hash text,
  add column if not exists display_name text not null default '',
  add column if not exists entered_email text not null default '',
  add column if not exists identity_verified boolean not null default false,
  add column if not exists login_history_id uuid,
  add column if not exists expires_at timestamptz not null default (now() + interval '4 hours'),
  add column if not exists revoked_at timestamptz,
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();

-- Ensure any legacy extra columns on professor_sessions do not block inserts
do $$
declare
  col_rec record;
begin
  for col_rec in
    select column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'professor_sessions'
      and is_nullable = 'NO'
      and column_name not in ('id', 'token_hash', 'expires_at', 'created_at')
  loop
    execute format(
      'alter table public.professor_sessions alter column %I drop not null',
      col_rec.column_name
    );
  end loop;
end
$$;

create unique index if not exists idx_professor_sessions_token_hash_uq
  on public.professor_sessions (token_hash);

alter table public.professor_sessions enable row level security;

-- ==========================================================================
-- 2. Short-Lived Super Admin Sessions (Server-Side Only — No Client Policies)
-- ==========================================================================
create table if not exists public.super_admin_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  login_history_id uuid,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_super_admin_sessions_token_hash
  on public.super_admin_sessions (token_hash);

alter table public.super_admin_sessions enable row level security;
-- Intentionally NO select/insert/update/delete policies for anon or authenticated:
-- Only Edge Functions using service_role manage super_admin_sessions.

-- ==========================================================================
-- 3. Server-Side Rate Limiting Table (Edge Function Service Role Only)
-- ==========================================================================
create table if not exists public.auth_rate_limits (
  scope_key text primary key,
  failed_attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.auth_rate_limits enable row level security;
-- Intentionally NO select/insert/update/delete policies for anon or authenticated.

-- ==========================================================================
-- 4. Extend login_history with Expiration & Session Status
-- ==========================================================================
alter table public.login_history
  add column if not exists expires_at timestamptz,
  add column if not exists session_status text not null default 'active';

-- ==========================================================================
-- 5. Ensure service_role has full privileges on public schema & tables
-- ==========================================================================
grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant all privileges on all functions in schema public to service_role;

alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant all privileges on sequences to service_role;

notify pgrst, 'reload schema';
