-- ==========================================================================
-- Skill Tracker — Complete Consolidated Supabase PostgreSQL Schema
-- Includes Migrations 001 through 005 (Tables, RLS Policies, Triggers & Realtime)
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

notify pgrst, 'reload schema';
