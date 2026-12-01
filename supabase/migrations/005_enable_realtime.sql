-- ==========================================================================
-- Migration 005: Enable Supabase Realtime for Skill Tracker Tables
-- ==========================================================================
-- Run this script in your Supabase Dashboard -> SQL Editor.

-- Ensure DELETE and UPDATE events carry full row columns for user_id filtering
alter table public.skills replica identity full;
alter table public.learning_plans replica identity full;
alter table public.plan_weeks replica identity full;
alter table public.learning_tasks replica identity full;
alter table public.daily_learning_logs replica identity full;

-- Add tables to the supabase_realtime publication idempotently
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
