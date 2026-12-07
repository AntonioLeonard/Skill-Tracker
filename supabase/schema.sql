-- ==========================================================================
-- Skill Tracker — Complete Consolidated Supabase PostgreSQL Schema
-- Includes Migrations 001 through 009 (Tables, RLS Policies, Triggers, Realtime & Permissions)
-- ==========================================================================
-- Execute this file once in Supabase Dashboard -> SQL Editor.

-- ==========================================================================
-- 1. User Profiles
-- ==========================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) > 0),
  email text not null,
  learning_focus text not null default '',
  weekly_goal_hours numeric(4, 1) not null default 5.0
    check (weekly_goal_hours >= 0 and weekly_goal_hours <= 168),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create or replace function public.set_profiles_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_profiles_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full_name text;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(new.email, 'Learner'), '@', 1)
  );

  insert into public.profiles (id, full_name, email)
  values (new.id, v_full_name, coalesce(new.email, ''))
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ==========================================================================
-- 2. Skills
-- ==========================================================================
create table if not exists public.skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  category text not null check (char_length(trim(category)) > 0),
  current_level text not null
    check (current_level in ('Beginner', 'Elementary', 'Intermediate', 'Advanced', 'Expert')),
  target_level text not null
    check (target_level in ('Beginner', 'Elementary', 'Intermediate', 'Advanced', 'Expert')),
  start_date date not null,
  target_date date not null check (target_date >= start_date),
  objective text not null default '',
  status text not null default 'in_progress'
    check (status in ('not_started', 'in_progress', 'completed', 'paused')),
  progress_percentage integer not null default 0
    check (progress_percentage >= 0 and progress_percentage <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_skills_user_created
  on public.skills (user_id, created_at desc);

alter table public.skills enable row level security;

drop policy if exists "Users can view their own skills" on public.skills;
create policy "Users can view their own skills"
  on public.skills for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own skills" on public.skills;
create policy "Users can insert their own skills"
  on public.skills for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own skills" on public.skills;
create policy "Users can update their own skills"
  on public.skills for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own skills" on public.skills;
create policy "Users can delete their own skills"
  on public.skills for delete to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_skills_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_skills_updated_at on public.skills;
create trigger trg_skills_updated_at
  before update on public.skills
  for each row execute function public.set_skills_updated_at();

-- ==========================================================================
-- 3. 12-Week Learning Planner (learning_plans, plan_weeks, learning_tasks)
-- ==========================================================================
create table if not exists public.learning_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  skill_id uuid not null references public.skills (id) on delete cascade,
  title text not null check (char_length(trim(title)) > 0),
  start_date date not null default current_date,
  target_date date,
  objective text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, skill_id)
);

alter table public.learning_plans
  add column if not exists target_date date,
  add column if not exists objective text not null default '';

create index if not exists idx_learning_plans_user_skill
  on public.learning_plans (user_id, skill_id);

create table if not exists public.plan_weeks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.learning_plans (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  week_number integer not null check (week_number >= 1 and week_number <= 12),
  title text not null default '',
  objective text not null default '',
  topics jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_id, week_number)
);

alter table public.plan_weeks
  add column if not exists title text not null default '';

create index if not exists idx_plan_weeks_plan_week
  on public.plan_weeks (plan_id, week_number);

create table if not exists public.learning_tasks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.learning_plans (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  skill_id uuid not null references public.skills (id) on delete cascade,
  week_number integer not null check (week_number >= 1 and week_number <= 12),
  title text not null check (char_length(trim(title)) > 0),
  description text not null default '',
  planned_date date not null,
  deadline date not null check (deadline >= planned_date),
  priority text not null default 'Medium'
    check (priority in ('Low', 'Medium', 'High')),
  status text not null default 'Not Started'
    check (status in ('Not Started', 'In Progress', 'Completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_learning_tasks_plan_week
  on public.learning_tasks (plan_id, week_number);

create index if not exists idx_learning_tasks_user_deadline
  on public.learning_tasks (user_id, deadline);

alter table public.learning_plans enable row level security;
alter table public.plan_weeks enable row level security;
alter table public.learning_tasks enable row level security;

drop policy if exists "Users can view their own learning plans" on public.learning_plans;
create policy "Users can view their own learning plans"
  on public.learning_plans for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own learning plans" on public.learning_plans;
create policy "Users can insert their own learning plans"
  on public.learning_plans for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own learning plans" on public.learning_plans;
create policy "Users can update their own learning plans"
  on public.learning_plans for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own learning plans" on public.learning_plans;
create policy "Users can delete their own learning plans"
  on public.learning_plans for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can view their own plan weeks" on public.plan_weeks;
create policy "Users can view their own plan weeks"
  on public.plan_weeks for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own plan weeks" on public.plan_weeks;
create policy "Users can insert their own plan weeks"
  on public.plan_weeks for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own plan weeks" on public.plan_weeks;
create policy "Users can update their own plan weeks"
  on public.plan_weeks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own plan weeks" on public.plan_weeks;
create policy "Users can delete their own plan weeks"
  on public.plan_weeks for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can view their own learning tasks" on public.learning_tasks;
create policy "Users can view their own learning tasks"
  on public.learning_tasks for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own learning tasks" on public.learning_tasks;
create policy "Users can insert their own learning tasks"
  on public.learning_tasks for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own learning tasks" on public.learning_tasks;
create policy "Users can update their own learning tasks"
  on public.learning_tasks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own learning tasks" on public.learning_tasks;
create policy "Users can delete their own learning tasks"
  on public.learning_tasks for delete to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_planner_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_learning_plans_updated_at on public.learning_plans;
create trigger trg_learning_plans_updated_at
  before update on public.learning_plans
  for each row execute function public.set_planner_updated_at();

drop trigger if exists trg_plan_weeks_updated_at on public.plan_weeks;
create trigger trg_plan_weeks_updated_at
  before update on public.plan_weeks
  for each row execute function public.set_planner_updated_at();

drop trigger if exists trg_learning_tasks_updated_at on public.learning_tasks;
create trigger trg_learning_tasks_updated_at
  before update on public.learning_tasks
  for each row execute function public.set_planner_updated_at();

-- ==========================================================================
-- 4. Daily Learning Progress Logs
-- ==========================================================================
create table if not exists public.daily_learning_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  skill_id uuid not null references public.skills (id) on delete cascade,
  task_id uuid references public.learning_tasks (id) on delete set null,
  log_date date not null default current_date,
  topic_learned text not null check (char_length(trim(topic_learned)) > 0),
  duration_minutes integer not null check (duration_minutes > 0 and duration_minutes <= 1440),
  summary text not null check (char_length(trim(summary)) > 0),
  difficulties text not null default '',
  resource_url text not null default '',
  evidence_url text not null default '',
  task_status text not null default 'In Progress'
    check (task_status in ('Not Started', 'In Progress', 'Completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_daily_logs_user_date
  on public.daily_learning_logs (user_id, log_date desc, created_at desc);

create index if not exists idx_daily_logs_user_skill
  on public.daily_learning_logs (user_id, skill_id);

create unique index if not exists uq_daily_logs_user_date_task
  on public.daily_learning_logs (user_id, log_date, skill_id, task_id)
  where task_id is not null;

create unique index if not exists uq_daily_logs_user_date_topic
  on public.daily_learning_logs (user_id, log_date, skill_id, lower(trim(topic_learned)))
  where task_id is null;

alter table public.daily_learning_logs enable row level security;

drop policy if exists "Users can view their own daily logs" on public.daily_learning_logs;
create policy "Users can view their own daily logs"
  on public.daily_learning_logs for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own daily logs" on public.daily_learning_logs;
create policy "Users can insert their own daily logs"
  on public.daily_learning_logs for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own daily logs" on public.daily_learning_logs;
create policy "Users can update their own daily logs"
  on public.daily_learning_logs for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own daily logs" on public.daily_learning_logs;
create policy "Users can delete their own daily logs"
  on public.daily_learning_logs for delete to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_daily_logs_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_daily_logs_updated_at on public.daily_learning_logs;
create trigger trg_daily_logs_updated_at
  before update on public.daily_learning_logs
  for each row execute function public.set_daily_logs_updated_at();

-- ==========================================================================
-- 5. Enable Supabase Realtime
-- ==========================================================================
alter table public.skills replica identity full;
alter table public.learning_plans replica identity full;
alter table public.plan_weeks replica identity full;
alter table public.learning_tasks replica identity full;
alter table public.daily_learning_logs replica identity full;

do $$
declare
  tbl text;
  tables_to_publish text[] := array[
    'skills',
    'learning_plans',
    'plan_weeks',
    'learning_tasks',
    'daily_learning_logs'
  ];
begin
  foreach tbl in array tables_to_publish loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end
$$;

-- ==========================================================================
-- 6. Ensure Supabase Data API Access & Refresh PostgREST Schema Cache
-- ==========================================================================
grant usage on schema public to anon, authenticated;
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.skills to authenticated;
grant select, insert, update, delete on table public.learning_plans to authenticated;
grant select, insert, update, delete on table public.plan_weeks to authenticated;
grant select, insert, update, delete on table public.learning_tasks to authenticated;
grant select, insert, update, delete on table public.daily_learning_logs to authenticated;

-- ==========================================================================
-- 7. Three-Role RBAC, Professor Read-Only Monitoring & Audit Logging
--    (Also available standalone in migrations/007_three_role_rbac_audit.sql)
-- ==========================================================================
alter table public.profiles
  add column if not exists role text not null default 'learner'
    check (role in ('learner', 'professor', 'super_admin')),
  add column if not exists account_status text not null default 'active'
    check (account_status in ('active', 'suspended')),
  add column if not exists last_login_at timestamptz;

create index if not exists idx_profiles_role
  on public.profiles (role);

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = (select auth.uid()) limit 1;
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select role = 'super_admin' and account_status = 'active'
      from public.profiles
      where id = (select auth.uid())
      limit 1
    ),
    false
  );
$$;

create or replace function public.is_professor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select role = 'professor' and account_status = 'active'
      from public.profiles
      where id = (select auth.uid())
      limit 1
    ),
    false
  );
$$;

create or replace function public.protect_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'authenticated' then
    if tg_op = 'INSERT' then
      new.role := 'learner';
      new.account_status := 'active';
      new.last_login_at := null;
    elsif tg_op = 'UPDATE' and not public.is_super_admin() then
      if new.role is distinct from old.role
         or new.account_status is distinct from old.account_status then
        raise exception 'Privileged profile columns (role, account_status) cannot be modified directly.';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_privileged_columns on public.profiles;
create trigger trg_protect_profile_privileged_columns
  before insert or update on public.profiles
  for each row execute function public.protect_profile_privileged_columns();

create table if not exists public.monitoring_settings (
  id integer primary key default 1 check (id = 1),
  target_learner_id uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.monitoring_settings (id, target_learner_id)
values (1, null)
on conflict (id) do nothing;

alter table public.monitoring_settings enable row level security;

drop policy if exists "Super admin can view monitoring settings" on public.monitoring_settings;
create policy "Super admin can view monitoring settings"
  on public.monitoring_settings for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Super admin can update monitoring settings" on public.monitoring_settings;
create policy "Super admin can update monitoring settings"
  on public.monitoring_settings for update to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

create or replace function public.designated_monitored_learner_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select target_learner_id from public.monitoring_settings where id = 1),
    (select id from public.profiles where role = 'learner' order by created_at asc limit 1)
  );
$$;

create table if not exists public.professor_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  display_name text not null check (char_length(trim(display_name)) > 0),
  identity_verified boolean not null default false,
  login_history_id uuid,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_professor_sessions_token_hash
  on public.professor_sessions (token_hash);

alter table public.professor_sessions enable row level security;

create table if not exists public.login_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  display_name text not null default '',
  email text not null default '',
  role text not null check (role in ('learner', 'professor', 'super_admin')),
  identity_verified boolean not null default true,
  session_info text not null default '',
  login_at timestamptz not null default now(),
  logout_at timestamptz
);

create index if not exists idx_login_history_login_at
  on public.login_history (login_at desc);

create index if not exists idx_login_history_user_id
  on public.login_history (user_id, login_at desc);

alter table public.login_history enable row level security;

drop policy if exists "Super admin can view all login history" on public.login_history;
create policy "Super admin can view all login history"
  on public.login_history for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Users can view their own login history" on public.login_history;
create policy "Users can view their own login history"
  on public.login_history for select to authenticated
  using ((select auth.uid()) = user_id);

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

alter table public.audit_events enable row level security;

drop policy if exists "Super admin can view all audit events" on public.audit_events;
create policy "Super admin can view all audit events"
  on public.audit_events for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Professors can view monitored learner learning events" on public.audit_events;
create policy "Professors can view monitored learner learning events"
  on public.audit_events for select to authenticated
  using (
    public.is_professor()
    and actor_user_id = public.designated_monitored_learner_id()
    and event_type not like 'auth.%'
  );

drop policy if exists "Learners can view their own audit events" on public.audit_events;
create policy "Learners can view their own audit events"
  on public.audit_events for select to authenticated
  using ((select auth.uid()) = actor_user_id);

drop policy if exists "Super admin can view all profiles" on public.profiles;
create policy "Super admin can view all profiles"
  on public.profiles for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Super admin can update profiles" on public.profiles;
create policy "Super admin can update profiles"
  on public.profiles for update to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

drop policy if exists "Professors can view monitored learner profile" on public.profiles;
create policy "Professors can view monitored learner profile"
  on public.profiles for select to authenticated
  using (
    public.is_professor()
    and id = public.designated_monitored_learner_id()
  );

drop policy if exists "Super admin can view all skills" on public.skills;
create policy "Super admin can view all skills"
  on public.skills for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Professors can view monitored learner skills" on public.skills;
create policy "Professors can view monitored learner skills"
  on public.skills for select to authenticated
  using (
    public.is_professor()
    and user_id = public.designated_monitored_learner_id()
  );

drop policy if exists "Users can insert their own skills" on public.skills;
create policy "Users can insert their own skills"
  on public.skills for insert to authenticated
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can update their own skills" on public.skills;
create policy "Users can update their own skills"
  on public.skills for update to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor())
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can delete their own skills" on public.skills;
create policy "Users can delete their own skills"
  on public.skills for delete to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Super admin can view all learning plans" on public.learning_plans;
create policy "Super admin can view all learning plans"
  on public.learning_plans for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Professors can view monitored learner plans" on public.learning_plans;
create policy "Professors can view monitored learner plans"
  on public.learning_plans for select to authenticated
  using (
    public.is_professor()
    and user_id = public.designated_monitored_learner_id()
  );

drop policy if exists "Users can insert their own learning plans" on public.learning_plans;
create policy "Users can insert their own learning plans"
  on public.learning_plans for insert to authenticated
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can update their own learning plans" on public.learning_plans;
create policy "Users can update their own learning plans"
  on public.learning_plans for update to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor())
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can delete their own learning plans" on public.learning_plans;
create policy "Users can delete their own learning plans"
  on public.learning_plans for delete to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Super admin can view all plan weeks" on public.plan_weeks;
create policy "Super admin can view all plan weeks"
  on public.plan_weeks for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Professors can view monitored learner plan weeks" on public.plan_weeks;
create policy "Professors can view monitored learner plan weeks"
  on public.plan_weeks for select to authenticated
  using (
    public.is_professor()
    and user_id = public.designated_monitored_learner_id()
  );

drop policy if exists "Users can insert their own plan weeks" on public.plan_weeks;
create policy "Users can insert their own plan weeks"
  on public.plan_weeks for insert to authenticated
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can update their own plan weeks" on public.plan_weeks;
create policy "Users can update their own plan weeks"
  on public.plan_weeks for update to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor())
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can delete their own plan weeks" on public.plan_weeks;
create policy "Users can delete their own plan weeks"
  on public.plan_weeks for delete to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Super admin can view all learning tasks" on public.learning_tasks;
create policy "Super admin can view all learning tasks"
  on public.learning_tasks for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Professors can view monitored learner tasks" on public.learning_tasks;
create policy "Professors can view monitored learner tasks"
  on public.learning_tasks for select to authenticated
  using (
    public.is_professor()
    and user_id = public.designated_monitored_learner_id()
  );

drop policy if exists "Users can insert their own learning tasks" on public.learning_tasks;
create policy "Users can insert their own learning tasks"
  on public.learning_tasks for insert to authenticated
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can update their own learning tasks" on public.learning_tasks;
create policy "Users can update their own learning tasks"
  on public.learning_tasks for update to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor())
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can delete their own learning tasks" on public.learning_tasks;
create policy "Users can delete their own learning tasks"
  on public.learning_tasks for delete to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Super admin can view all daily logs" on public.daily_learning_logs;
create policy "Super admin can view all daily logs"
  on public.daily_learning_logs for select to authenticated
  using (public.is_super_admin());

drop policy if exists "Professors can view monitored learner daily logs" on public.daily_learning_logs;
create policy "Professors can view monitored learner daily logs"
  on public.daily_learning_logs for select to authenticated
  using (
    public.is_professor()
    and user_id = public.designated_monitored_learner_id()
  );

drop policy if exists "Users can insert their own daily logs" on public.daily_learning_logs;
create policy "Users can insert their own daily logs"
  on public.daily_learning_logs for insert to authenticated
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can update their own daily logs" on public.daily_learning_logs;
create policy "Users can update their own daily logs"
  on public.daily_learning_logs for update to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor())
  with check ((select auth.uid()) = user_id and not public.is_professor());

drop policy if exists "Users can delete their own daily logs" on public.daily_learning_logs;
create policy "Users can delete their own daily logs"
  on public.daily_learning_logs for delete to authenticated
  using ((select auth.uid()) = user_id and not public.is_professor());

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full_name text;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(new.email, 'Learner'), '@', 1)
  );

  insert into public.profiles (id, full_name, email, role, account_status)
  values (new.id, v_full_name, coalesce(new.email, ''), 'learner', 'active')
  on conflict (id) do nothing;

  insert into public.audit_events (
    actor_user_id,
    actor_role,
    actor_display_name,
    actor_email,
    event_type,
    related_record_id,
    event_description
  )
  values (
    new.id,
    'learner',
    v_full_name,
    coalesce(new.email, ''),
    'auth.register',
    new.id::text,
    format('New learner registered: %s', v_full_name)
  );

  return new;
end;
$$;

create or replace function public.log_learning_audit_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_record_id text;
  v_actor_name text;
  v_actor_email text;
  v_actor_role text;
  v_event_type text;
  v_desc text;
begin
  if tg_op = 'DELETE' then
    v_user_id := old.user_id;
    v_record_id := old.id::text;
  else
    v_user_id := new.user_id;
    v_record_id := new.id::text;
  end if;

  select full_name, email, role
    into v_actor_name, v_actor_email, v_actor_role
  from public.profiles
  where id = v_user_id
  limit 1;

  v_actor_name := coalesce(v_actor_name, 'Learner');
  v_actor_email := coalesce(v_actor_email, '');
  v_actor_role := coalesce(v_actor_role, 'learner');

  if tg_table_name = 'skills' then
    if tg_op = 'INSERT' then
      v_event_type := 'skill.created';
      v_desc := format('Skill added: %s (%s)', new.name, new.category);
    elsif tg_op = 'UPDATE' then
      v_event_type := 'skill.updated';
      v_desc := format('Skill updated: %s (%s%% progress)', new.name, new.progress_percentage);
    else
      v_event_type := 'skill.deleted';
      v_desc := format('Skill deleted: %s', old.name);
    end if;

  elsif tg_table_name = 'learning_plans' then
    if tg_op = 'INSERT' then
      v_event_type := 'plan.created';
      v_desc := format('12-week learning plan created: %s', new.title);
    elsif tg_op = 'UPDATE' then
      v_event_type := 'plan.updated';
      v_desc := format('Learning plan updated: %s', new.title);
    else
      v_event_type := 'plan.deleted';
      v_desc := format('Learning plan deleted: %s', old.title);
    end if;

  elsif tg_table_name = 'plan_weeks' then
    if tg_op = 'UPDATE' and (
      new.objective is distinct from old.objective
      or new.topics is distinct from old.topics
      or new.title is distinct from old.title
    ) then
      v_event_type := 'week.updated';
      v_desc := format('Week %s objectives/topics updated', new.week_number);
    else
      return null;
    end if;

  elsif tg_table_name = 'learning_tasks' then
    if tg_op = 'INSERT' then
      v_event_type := 'task.created';
      v_desc := format('Task created for Week %s: %s', new.week_number, new.title);
    elsif tg_op = 'UPDATE' then
      if new.status = 'Completed' and old.status is distinct from 'Completed' then
        v_event_type := 'task.completed';
        v_desc := format('Task marked completed (Week %s): %s', new.week_number, new.title);
      else
        v_event_type := 'task.updated';
        v_desc := format('Task updated (Week %s): %s [%s]', new.week_number, new.title, new.status);
      end if;
    else
      v_event_type := 'task.deleted';
      v_desc := format('Task deleted: %s', old.title);
    end if;

  elsif tg_table_name = 'daily_learning_logs' then
    if tg_op = 'INSERT' then
      v_event_type := 'daily_log.created';
      v_desc := format('Daily learning session recorded: %s (%s min)', new.topic_learned, new.duration_minutes);
    elsif tg_op = 'UPDATE' then
      if new.duration_minutes is distinct from old.duration_minutes then
        v_event_type := 'daily_log.duration_updated';
        v_desc := format('Learning duration updated for %s (%s min)', new.topic_learned, new.duration_minutes);
      else
        v_event_type := 'daily_log.updated';
        v_desc := format('Daily learning record updated: %s', new.topic_learned);
      end if;
    else
      v_event_type := 'daily_log.deleted';
      v_desc := format('Daily learning record deleted: %s', old.topic_learned);
    end if;
  end if;

  if v_event_type is not null then
    insert into public.audit_events (
      actor_user_id,
      actor_role,
      actor_display_name,
      actor_email,
      event_type,
      related_record_id,
      event_description
    )
    values (
      v_user_id,
      v_actor_role,
      v_actor_name,
      v_actor_email,
      v_event_type,
      v_record_id,
      v_desc
    );
  end if;

  return null;
end;
$$;

drop trigger if exists trg_audit_skills on public.skills;
create trigger trg_audit_skills
  after insert or update or delete on public.skills
  for each row execute function public.log_learning_audit_event();

drop trigger if exists trg_audit_learning_plans on public.learning_plans;
create trigger trg_audit_learning_plans
  after insert or update or delete on public.learning_plans
  for each row execute function public.log_learning_audit_event();

drop trigger if exists trg_audit_plan_weeks on public.plan_weeks;
create trigger trg_audit_plan_weeks
  after update on public.plan_weeks
  for each row execute function public.log_learning_audit_event();

drop trigger if exists trg_audit_learning_tasks on public.learning_tasks;
create trigger trg_audit_learning_tasks
  after insert or update or delete on public.learning_tasks
  for each row execute function public.log_learning_audit_event();

drop trigger if exists trg_audit_daily_learning_logs on public.daily_learning_logs;
create trigger trg_audit_daily_learning_logs
  after insert or update or delete on public.daily_learning_logs
  for each row execute function public.log_learning_audit_event();

alter table public.profiles replica identity full;
alter table public.audit_events replica identity full;
alter table public.login_history replica identity full;

do $$
declare
  tbl text;
  tables_to_publish text[] := array[
    'profiles',
    'audit_events',
    'login_history'
  ];
begin
  foreach tbl in array tables_to_publish loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end
$$;

grant select on table public.audit_events to authenticated;
grant select on table public.login_history to authenticated;
grant select, update on table public.monitoring_settings to authenticated;

-- ==========================================================================
-- Migration 008: Password-Only Super Admin Sessions, Rate Limiting & Session Status
-- ==========================================================================
alter table public.professor_sessions
  add column if not exists entered_email text not null default '',
  add column if not exists last_seen_at timestamptz not null default now();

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

create table if not exists public.auth_rate_limits (
  scope_key text primary key,
  failed_attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.auth_rate_limits enable row level security;

alter table public.login_history
  add column if not exists expires_at timestamptz,
  add column if not exists session_status text not null default 'active';

-- ==========================================================================
-- Migration 009: Keep RLS Enabled, Block anon Table Access, Restore service_role
-- ==========================================================================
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

grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant all privileges on all functions in schema public to service_role;

alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant all privileges on sequences to service_role;

notify pgrst, 'reload schema';
