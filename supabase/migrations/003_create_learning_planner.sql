-- ==========================================================================
-- Migration 003: 12-Week Learning Planner Tables with Row Level Security (RLS)
-- ==========================================================================
-- Run this script in your Supabase Dashboard -> SQL Editor.

-- 1. Learning Plans (one 12-week plan per skill per user)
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

comment on table public.learning_plans is
  '12-week structured learning roadmap associated with a specific user skill.';

create index if not exists idx_learning_plans_user_skill
  on public.learning_plans (user_id, skill_id);

-- 2. Weekly Objectives & Topics (Week 1 to Week 12)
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

comment on table public.plan_weeks is
  'Weekly objectives and study topics for Weeks 1-12 of a learning plan.';

create index if not exists idx_plan_weeks_plan_week
  on public.plan_weeks (plan_id, week_number);

-- 3. Individual Learning Tasks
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

comment on table public.learning_tasks is
  'Individual learning tasks with user-controlled completion status.';

create index if not exists idx_learning_tasks_plan_week
  on public.learning_tasks (plan_id, week_number);

create index if not exists idx_learning_tasks_user_deadline
  on public.learning_tasks (user_id, deadline);

-- 4. Enable Row Level Security
alter table public.learning_plans enable row level security;
alter table public.plan_weeks enable row level security;
alter table public.learning_tasks enable row level security;

-- 5. RLS Policies for learning_plans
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

-- 6. RLS Policies for plan_weeks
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

-- 7. RLS Policies for learning_tasks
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

-- 8. Maintain updated_at timestamps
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
