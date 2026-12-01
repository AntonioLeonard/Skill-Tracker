-- ==========================================================================
-- Migration 004: Daily Learning Records Table with RLS & Duplicate Prevention
-- ==========================================================================
-- Run this script in your Supabase Dashboard -> SQL Editor.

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

comment on table public.daily_learning_logs is
  'Daily learning progress logs tied to skills and optional learning tasks.';

create index if not exists idx_daily_logs_user_date
  on public.daily_learning_logs (user_id, log_date desc, created_at desc);

create index if not exists idx_daily_logs_user_skill
  on public.daily_learning_logs (user_id, skill_id);

-- Prevent duplicate records for the same user, date, skill, and task
create unique index if not exists uq_daily_logs_user_date_task
  on public.daily_learning_logs (user_id, log_date, skill_id, task_id)
  where task_id is not null;

-- Prevent duplicate records for the same user, date, skill, and topic when no task is selected
create unique index if not exists uq_daily_logs_user_date_topic
  on public.daily_learning_logs (user_id, log_date, skill_id, lower(trim(topic_learned)))
  where task_id is null;

-- Enable Row Level Security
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

-- Maintain updated_at timestamp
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
