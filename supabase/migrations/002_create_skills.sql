-- ==========================================================================
-- Migration 002: Skills Table with Row Level Security (RLS)
-- ==========================================================================
-- Run this script in your Supabase Dashboard -> SQL Editor.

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

comment on table public.skills is
  'Individual learning skills tracked per authenticated user.';

create index if not exists idx_skills_user_created
  on public.skills (user_id, created_at desc);

-- Enable Row Level Security
alter table public.skills enable row level security;

-- RLS Policies: full CRUD scoped strictly to the owning user
drop policy if exists "Users can view their own skills" on public.skills;
create policy "Users can view their own skills"
  on public.skills
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own skills" on public.skills;
create policy "Users can insert their own skills"
  on public.skills
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own skills" on public.skills;
create policy "Users can update their own skills"
  on public.skills
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own skills" on public.skills;
create policy "Users can delete their own skills"
  on public.skills
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Automatically maintain updated_at timestamp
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
  for each row
  execute function public.set_skills_updated_at();

-- Ensure Supabase Data API roles can access public.skills (enforced by RLS)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.skills to authenticated;

-- Refresh PostgREST / Supabase Data API schema cache
notify pgrst, 'reload schema';
