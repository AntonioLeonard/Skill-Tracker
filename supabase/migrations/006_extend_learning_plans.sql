-- ==========================================================================
-- Migration 006: Extend Learning Plans & Plan Weeks Metadata (Idempotent)
-- ==========================================================================
-- Safe additive migration for existing databases; preserves all existing rows.

alter table public.learning_plans
  add column if not exists target_date date,
  add column if not exists objective text not null default '';

alter table public.plan_weeks
  add column if not exists title text not null default '';

-- Refresh PostgREST / Supabase Data API schema cache
notify pgrst, 'reload schema';
