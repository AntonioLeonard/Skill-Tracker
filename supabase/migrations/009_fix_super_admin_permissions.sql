-- ==========================================================================
-- Migration 009: Fix Super Admin & Professor Server-Side Permissions (Keep RLS Enabled)
-- ==========================================================================
-- Run this script once in Supabase Dashboard -> SQL Editor.
-- Safe, self-contained & idempotent:
--   - Ensures all RBAC/session/audit tables and columns from 007 & 008 exist
--   - Keeps Row Level Security (RLS) enabled on all tables
--   - Revokes anonymous/public table access
--   - Restores server-side service_role privileges required by Edge Functions
--     (admin-actions, professor-monitor, professor-auth, super-admin-login, audit-log)

-- 1. Ensure RBAC profile columns exist (safe if 007 was skipped or partial)
alter table if exists public.profiles
  add column if not exists role text not null default 'learner'
    check (role in ('learner', 'professor', 'super_admin')),
  add column if not exists account_status text not null default 'active'
    check (account_status in ('active', 'suspended')),
  add column if not exists last_login_at timestamptz;

create index if not exists idx_profiles_role
  on public.profiles (role);

-- 2. Ensure monitoring, audit, session & rate-limit tables exist (safe if 007/008 were skipped)
create table if not exists public.monitoring_settings (
  id integer primary key default 1 check (id = 1),
  target_learner_id uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.monitoring_settings (id, target_learner_id)
values (1, null)
on conflict (id) do nothing;

create table if not exists public.login_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  display_name text not null default '',
  email text not null default '',
  role text not null check (role in ('learner', 'professor', 'super_admin')),
  identity_verified boolean not null default true,
  session_info text not null default '',
  login_at timestamptz not null default now(),
  logout_at timestamptz,
  expires_at timestamptz,
  session_status text not null default 'active'
);

alter table if exists public.login_history
  add column if not exists expires_at timestamptz,
  add column if not exists session_status text not null default 'active';

create index if not exists idx_login_history_login_at
  on public.login_history (login_at desc);

create index if not exists idx_login_history_user_id
  on public.login_history (user_id, login_at desc);

create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_role text not null check (actor_role in ('learner', 'professor', 'super_admin', 'anonymous')),
  actor_display_name text not null default '',
  actor_email text not null default '',
  event_type text not null,
  related_record_id text,
  event_description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_events_created_at
  on public.audit_events (created_at desc);

create index if not exists idx_audit_events_actor_type
  on public.audit_events (actor_user_id, event_type, created_at desc);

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

alter table if exists public.professor_sessions
  add column if not exists entered_email text not null default '',
  add column if not exists last_seen_at timestamptz not null default now();

create index if not exists idx_professor_sessions_token_hash
  on public.professor_sessions (token_hash);

create table if not exists public.auth_rate_limits (
  scope_key text primary key,
  failed_attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- 3. Keep Row Level Security ENABLED on all application & admin tables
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

-- 4. Guarantee anonymous (unauthenticated) callers have NO table access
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

-- 5. Grant schema usage & explicit server-side service_role privileges
--    (Fixes "permission denied for table profiles" in admin-actions & professor-monitor)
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

grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant all privileges on all functions in schema public to service_role;

alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant all privileges on sequences to service_role;

-- 6. Keep authenticated learner/professor privileges properly scoped (RLS enforces row isolation)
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
