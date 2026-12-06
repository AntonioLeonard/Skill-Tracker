-- ==========================================================================
-- Migration 009: Fix Super Admin Server-Side Permissions (Keep RLS Enabled)
-- ==========================================================================
-- Run this script once in Supabase Dashboard -> SQL Editor.
-- Safe & idempotent: keeps Row Level Security (RLS) enabled on all tables,
-- keeps anonymous/public access blocked, and restores server-side
-- service_role table privileges required by Edge Functions (admin-actions).

-- 1. Ensure session & rate-limit tables exist (safe if 008 was not run yet)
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

create table if not exists public.auth_rate_limits (
  scope_key text primary key,
  failed_attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table if exists public.login_history
  add column if not exists expires_at timestamptz,
  add column if not exists session_status text not null default 'active';

-- 2. Keep Row Level Security ENABLED on all application & admin tables
alter table if exists public.profiles enable row level security;
alter table if exists public.skills enable row level security;
alter table if exists public.learning_plans enable row level security;
alter table if exists public.plan_weeks enable row level security;
alter table if exists public.learning_tasks enable row level security;
alter table if exists public.daily_learning_logs enable row level security;
alter table if exists public.monitoring_settings enable row level security;
alter table if exists public.login_history enable row level security;
alter table if exists public.audit_events enable row level security;
alter table if exists public.professor_sessions enable row level security;
alter table if exists public.super_admin_sessions enable row level security;
alter table if exists public.auth_rate_limits enable row level security;

-- 3. Guarantee anonymous (unauthenticated) callers have NO table access
revoke all privileges on table public.profiles from anon;
revoke all privileges on table public.skills from anon;
revoke all privileges on table public.learning_plans from anon;
revoke all privileges on table public.plan_weeks from anon;
revoke all privileges on table public.learning_tasks from anon;
revoke all privileges on table public.daily_learning_logs from anon;
revoke all privileges on table public.monitoring_settings from anon;
revoke all privileges on table public.login_history from anon;
revoke all privileges on table public.audit_events from anon;
revoke all privileges on table public.professor_sessions from anon;
revoke all privileges on table public.super_admin_sessions from anon;
revoke all privileges on table public.auth_rate_limits from anon;

-- 4. Grant schema usage & explicit server-side service_role privileges
--    (Fixes "permission denied for table profiles" in admin-actions Edge Function)
grant usage on schema public to anon, authenticated, service_role;

grant all privileges on table public.profiles to service_role;
grant all privileges on table public.skills to service_role;
grant all privileges on table public.learning_plans to service_role;
grant all privileges on table public.plan_weeks to service_role;
grant all privileges on table public.learning_tasks to service_role;
grant all privileges on table public.daily_learning_logs to service_role;
grant all privileges on table public.monitoring_settings to service_role;
grant all privileges on table public.login_history to service_role;
grant all privileges on table public.audit_events to service_role;
grant all privileges on table public.professor_sessions to service_role;
grant all privileges on table public.super_admin_sessions to service_role;
grant all privileges on table public.auth_rate_limits to service_role;

grant all privileges on all sequences in schema public to service_role;
grant all privileges on all functions in schema public to service_role;

alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant all privileges on sequences to service_role;

-- 5. Keep authenticated learner/professor privileges properly scoped (RLS enforces row isolation)
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.skills to authenticated;
grant select, insert, update, delete on table public.learning_plans to authenticated;
grant select, insert, update, delete on table public.plan_weeks to authenticated;
grant select, insert, update, delete on table public.learning_tasks to authenticated;
grant select, insert, update, delete on table public.daily_learning_logs to authenticated;
grant select on table public.login_history to authenticated;
grant select on table public.audit_events to authenticated;
grant select, update on table public.monitoring_settings to authenticated;

notify pgrst, 'reload schema';
