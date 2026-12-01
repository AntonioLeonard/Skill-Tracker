import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const BASE_PLAN_COLUMNS = 'id, user_id, skill_id, title, start_date, created_at, updated_at';
const PLAN_COLUMNS =
  'id, user_id, skill_id, title, start_date, target_date, objective, created_at, updated_at';
const BASE_WEEK_COLUMNS =
  'id, plan_id, user_id, week_number, objective, topics, created_at, updated_at';
const WEEK_COLUMNS =
  'id, plan_id, user_id, week_number, title, objective, topics, created_at, updated_at';
const TASK_COLUMNS =
  'id, plan_id, user_id, skill_id, week_number, title, description, planned_date, deadline, priority, status, created_at, updated_at';

const PRIORITY_WEIGHT = {
  High: 0,
  Medium: 1,
  Low: 2,
};

function requireClient(clientOverride) {
  const client = clientOverride || getSupabaseClient();
  if (!client) {
    return {
      client: null,
      error: new Error('Supabase client is not initialized.'),
    };
  }
  return { client, error: null };
}

function isMissingColumnError(error) {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

function addDaysToIso(isoDate, days) {
  if (!isoDate) return '';
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/**
 * Translates raw Supabase / PostgREST errors for the planner into friendly UI messages.
 */
export function formatPlannerErrorMessage(
  error,
  action = 'complete this action'
) {
  const code = String(error?.code || '').toUpperCase();
  const rawMessage = String(error?.message || '').toLowerCase();

  if (
    code === 'PGRST205' ||
    rawMessage.includes('schema cache') ||
    rawMessage.includes('could not find the table') ||
    rawMessage.includes('does not exist')
  ) {
    return '12-Week Planner tables are not set up in Supabase yet. Please run supabase/schema.sql in your Supabase SQL Editor.';
  }

  if (
    code === '42501' ||
    rawMessage.includes('row-level security') ||
    rawMessage.includes('permission denied')
  ) {
    return `You do not have permission to ${action}. Please sign in again and retry.`;
  }

  if (code === '23514' || rawMessage.includes('check constraint')) {
    return 'Please check your task dates—deadline must be on or after the planned date.';
  }

  if (
    rawMessage.includes('failed to fetch') ||
    rawMessage.includes('network') ||
    rawMessage.includes('timeout')
  ) {
    return `Unable to ${action} due to a network error. Please check your connection and try again.`;
  }

  return error?.message || `Unable to ${action}. Please try again.`;
}

/**
 * Computes the default 12-week target completion date (start_date + 83 days).
 */
export function computePlanTargetDate(startDate) {
  return addDaysToIso(startDate, 83);
}

/**
 * Computes the start and deadline ISO dates for a specific week (1..12).
 */
export function computeWeekDateRange(startDate, weekNumber = 1) {
  const safeWeek = Math.min(12, Math.max(1, Number(weekNumber) || 1));
  const weekStart = addDaysToIso(startDate, (safeWeek - 1) * 7);
  const weekDeadline = addDaysToIso(startDate, safeWeek * 7 - 1);
  return { weekStart, weekDeadline };
}

/**
 * Computes the current active week (1..12) from the plan start_date.
 * Never marks tasks or weeks completed automatically based on dates.
 */
export function computeCurrentActiveWeek(startDate, referenceDate = new Date()) {
  if (!startDate) return 1;
  const start = new Date(`${startDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return 1;

  const ref = new Date(referenceDate);
  ref.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((ref.getTime() - start.getTime()) / 86400000);
  if (diffDays < 0) return 1;
  return Math.min(12, Math.floor(diffDays / 7) + 1);
}

/**
 * Loads the 12-week plan, weeks (1..12), and tasks for a given user and skill.
 */
export async function getPlanBySkill(userId, skillId, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { plan: null, weeks: [], tasks: [], error: clientError };
  }

  try {
    let { data: plan, error: planError } = await client
      .from('learning_plans')
      .select(PLAN_COLUMNS)
      .eq('user_id', userId)
      .eq('skill_id', skillId)
      .maybeSingle();

    if (planError && isMissingColumnError(planError)) {
      const fallback = await client
        .from('learning_plans')
        .select(BASE_PLAN_COLUMNS)
        .eq('user_id', userId)
        .eq('skill_id', skillId)
        .maybeSingle();
      plan = fallback.data;
      planError = fallback.error;
    }

    if (planError) {
      logger.error('Failed to load learning plan:', planError);
      return { plan: null, weeks: [], tasks: [], error: planError };
    }

    if (!plan) {
      return { plan: null, weeks: [], tasks: [], error: null };
    }

    const normalizedPlan = {
      ...plan,
      target_date: plan.target_date || computePlanTargetDate(plan.start_date),
      objective: plan.objective || '',
    };

    let weeksRes = await client
      .from('plan_weeks')
      .select(WEEK_COLUMNS)
      .eq('plan_id', plan.id)
      .eq('user_id', userId)
      .order('week_number', { ascending: true });

    if (weeksRes.error && isMissingColumnError(weeksRes.error)) {
      weeksRes = await client
        .from('plan_weeks')
        .select(BASE_WEEK_COLUMNS)
        .eq('plan_id', plan.id)
        .eq('user_id', userId)
        .order('week_number', { ascending: true });
    }

    const tasksRes = await client
      .from('learning_tasks')
      .select(TASK_COLUMNS)
      .eq('plan_id', plan.id)
      .eq('user_id', userId)
      .order('deadline', { ascending: true });

    if (weeksRes.error) {
      logger.error('Failed to load plan weeks:', weeksRes.error);
      return { plan: normalizedPlan, weeks: [], tasks: [], error: weeksRes.error };
    }
    if (tasksRes.error) {
      logger.error('Failed to load learning tasks:', tasksRes.error);
      return {
        plan: normalizedPlan,
        weeks: weeksRes.data || [],
        tasks: [],
        error: tasksRes.error,
      };
    }

    return {
      plan: normalizedPlan,
      weeks: weeksRes.data || [],
      tasks: tasksRes.data || [],
      error: null,
    };
  } catch (error) {
    logger.error('Failed to load learning plan:', error);
    return { plan: null, weeks: [], tasks: [], error };
  }
}

/**
 * Creates a new 12-week learning plan and seeds Weeks 1 through 12.
 */
export async function createLearningPlan(
  userId,
  skillId,
  { title, startDate, targetDate = '', objective = '' },
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { plan: null, weeks: [], error: clientError };
  }

  const resolvedTargetDate = targetDate || computePlanTargetDate(startDate);
  const trimmedObjective = String(objective || '').trim();

  try {
    let { data: plan, error: planError } = await client
      .from('learning_plans')
      .insert({
        user_id: userId,
        skill_id: skillId,
        title: title.trim(),
        start_date: startDate,
        target_date: resolvedTargetDate,
        objective: trimmedObjective,
      })
      .select(PLAN_COLUMNS)
      .single();

    if (planError && isMissingColumnError(planError)) {
      const fallback = await client
        .from('learning_plans')
        .insert({
          user_id: userId,
          skill_id: skillId,
          title: title.trim(),
          start_date: startDate,
        })
        .select(BASE_PLAN_COLUMNS)
        .single();
      plan = fallback.data;
      planError = fallback.error;
    }

    if (planError) {
      logger.error('Failed to create learning plan:', planError);
      return { plan: null, weeks: [], error: planError };
    }

    const normalizedPlan = {
      ...plan,
      target_date: plan.target_date || resolvedTargetDate,
      objective: plan.objective ?? trimmedObjective,
    };

    const weekRows = Array.from({ length: 12 }, (_, idx) => ({
      plan_id: plan.id,
      user_id: userId,
      week_number: idx + 1,
      title: `Week ${idx + 1}`,
      objective: '',
      topics: [],
    }));

    let { data: weeks, error: weeksError } = await client
      .from('plan_weeks')
      .insert(weekRows)
      .select(WEEK_COLUMNS);

    if (weeksError && isMissingColumnError(weeksError)) {
      const baseWeekRows = Array.from({ length: 12 }, (_, idx) => ({
        plan_id: plan.id,
        user_id: userId,
        week_number: idx + 1,
        objective: '',
        topics: [],
      }));
      const fallbackWeeks = await client
        .from('plan_weeks')
        .insert(baseWeekRows)
        .select(BASE_WEEK_COLUMNS);
      weeks = fallbackWeeks.data;
      weeksError = fallbackWeeks.error;
    }

    if (weeksError) {
      logger.error('Failed to seed plan weeks:', weeksError);
      return { plan: normalizedPlan, weeks: [], error: weeksError };
    }

    const sortedWeeks = (weeks || [])
      .slice()
      .sort((a, b) => a.week_number - b.week_number);
    return { plan: normalizedPlan, weeks: sortedWeeks, error: null };
  } catch (error) {
    logger.error('Failed to create learning plan:', error);
    return { plan: null, weeks: [], error };
  }
}

/**
 * Updates an existing 12-week learning plan's metadata (title, dates, objective).
 */
export async function updateLearningPlan(
  planId,
  userId,
  { title, startDate, targetDate, objective },
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { plan: null, error: clientError };

  const patch = {};
  if (title !== undefined) patch.title = String(title).trim();
  if (startDate !== undefined) patch.start_date = startDate;
  if (targetDate !== undefined) {
    patch.target_date = targetDate || computePlanTargetDate(startDate);
  }
  if (objective !== undefined) patch.objective = String(objective).trim();

  try {
    let { data, error } = await client
      .from('learning_plans')
      .update(patch)
      .eq('id', planId)
      .eq('user_id', userId)
      .select(PLAN_COLUMNS)
      .single();

    if (error && isMissingColumnError(error)) {
      const basePatch = {};
      if (patch.title !== undefined) basePatch.title = patch.title;
      if (patch.start_date !== undefined) basePatch.start_date = patch.start_date;
      const fallback = await client
        .from('learning_plans')
        .update(basePatch)
        .eq('id', planId)
        .eq('user_id', userId)
        .select(BASE_PLAN_COLUMNS)
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      logger.error('Failed to update learning plan:', error);
      return { plan: null, error };
    }

    return {
      plan: data
        ? {
            ...data,
            target_date:
              data.target_date ||
              patch.target_date ||
              computePlanTargetDate(data.start_date),
            objective: data.objective ?? patch.objective ?? '',
          }
        : null,
      error: null,
    };
  } catch (error) {
    logger.error('Failed to update learning plan:', error);
    return { plan: null, error };
  }
}

/**
 * Updates a week's title, learning objective, and/or topics list.
 */
export async function saveWeekDetails(
  weekId,
  userId,
  { title, objective, topics },
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { week: null, error: clientError };

  const patch = {};
  if (title !== undefined) {
    patch.title = String(title).trim();
  }
  if (objective !== undefined) {
    patch.objective = String(objective).trim();
  }
  if (topics !== undefined) {
    patch.topics = Array.isArray(topics) ? topics : [];
  }

  try {
    let { data, error } = await client
      .from('plan_weeks')
      .update(patch)
      .eq('id', weekId)
      .eq('user_id', userId)
      .select(WEEK_COLUMNS)
      .single();

    if (error && isMissingColumnError(error)) {
      const basePatch = { ...patch };
      delete basePatch.title;
      if (Object.keys(basePatch).length === 0) {
        return { week: null, error };
      }
      const fallback = await client
        .from('plan_weeks')
        .update(basePatch)
        .eq('id', weekId)
        .eq('user_id', userId)
        .select(BASE_WEEK_COLUMNS)
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      logger.error('Failed to save week details:', error);
    }

    return { week: data ?? null, error: error ?? null };
  } catch (error) {
    logger.error('Failed to save week details:', error);
    return { week: null, error };
  }
}

/**
 * Creates a learning task inside a plan week.
 * Completion status is never auto-set by date; it defaults to user choice ('Not Started').
 */
export async function createTask(
  userId,
  planId,
  payload,
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { task: null, error: clientError };

  try {
    const row = {
      user_id: userId,
      plan_id: planId,
      skill_id: payload.skillId,
      week_number: Number(payload.weekNumber),
      title: payload.title.trim(),
      description: String(payload.description || '').trim(),
      planned_date: payload.plannedDate,
      deadline: payload.deadline,
      priority: payload.priority || 'Medium',
      status: payload.status || 'Not Started',
    };

    const { data, error } = await client
      .from('learning_tasks')
      .insert(row)
      .select(TASK_COLUMNS)
      .single();

    if (error) {
      logger.error('Failed to create task:', error);
    }

    return { task: data ?? null, error: error ?? null };
  } catch (error) {
    logger.error('Failed to create task:', error);
    return { task: null, error };
  }
}

/**
 * Updates an existing learning task (fields and/or user-controlled status).
 */
export async function updateTask(
  taskId,
  userId,
  payload,
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { task: null, error: clientError };

  const patch = {};
  if (payload.title !== undefined) patch.title = payload.title.trim();
  if (payload.description !== undefined) {
    patch.description = String(payload.description).trim();
  }
  if (payload.skillId !== undefined) patch.skill_id = payload.skillId;
  if (payload.weekNumber !== undefined) {
    patch.week_number = Number(payload.weekNumber);
  }
  if (payload.plannedDate !== undefined) patch.planned_date = payload.plannedDate;
  if (payload.deadline !== undefined) patch.deadline = payload.deadline;
  if (payload.priority !== undefined) patch.priority = payload.priority;
  if (payload.status !== undefined) patch.status = payload.status;

  try {
    const { data, error } = await client
      .from('learning_tasks')
      .update(patch)
      .eq('id', taskId)
      .eq('user_id', userId)
      .select(TASK_COLUMNS)
      .single();

    if (error) {
      logger.error('Failed to update task:', error);
    }

    return { task: data ?? null, error: error ?? null };
  } catch (error) {
    logger.error('Failed to update task:', error);
    return { task: null, error };
  }
}

/**
 * Deletes a learning task permanently.
 */
export async function deleteTask(taskId, userId, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { error: clientError };

  try {
    const { error } = await client
      .from('learning_tasks')
      .delete()
      .eq('id', taskId)
      .eq('user_id', userId);

    if (error) {
      logger.error('Failed to delete task:', error);
    }

    return { error: error ?? null };
  } catch (error) {
    logger.error('Failed to delete task:', error);
    return { error };
  }
}

/**
 * Returns non-completed tasks sorted by nearest deadline, then priority.
 * Never alters task status based on dates.
 */
export function getUpcomingTasks(tasks = []) {
  return tasks
    .filter((task) => task.status !== 'Completed')
    .slice()
    .sort((a, b) => {
      if (a.deadline !== b.deadline) {
        return a.deadline < b.deadline ? -1 : 1;
      }
      return (PRIORITY_WEIGHT[a.priority] ?? 1) - (PRIORITY_WEIGHT[b.priority] ?? 1);
    });
}

/**
 * Lists all learning plans belonging to a given user.
 */
export async function listAllPlans(userId, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { plans: [], error: clientError };

  try {
    let { data, error } = await client
      .from('learning_plans')
      .select(PLAN_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error && isMissingColumnError(error)) {
      const fallback = await client
        .from('learning_plans')
        .select(BASE_PLAN_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      data = fallback.data;
      error = fallback.error;
    }

    const plans = (data || []).map((plan) => ({
      ...plan,
      target_date: plan.target_date || computePlanTargetDate(plan.start_date),
      objective: plan.objective || '',
    }));

    return { plans, error: error ?? null };
  } catch (error) {
    logger.error('Failed to list all learning plans:', error);
    return { plans: [], error };
  }
}

/**
 * Lists all learning tasks belonging to a given user across all plans.
 */
export async function listAllTasks(userId, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { tasks: [], error: clientError };

  try {
    const { data, error } = await client
      .from('learning_tasks')
      .select(TASK_COLUMNS)
      .eq('user_id', userId)
      .order('deadline', { ascending: true });

    return { tasks: data || [], error: error ?? null };
  } catch (error) {
    logger.error('Failed to list all learning tasks:', error);
    return { tasks: [], error };
  }
}

/**
 * Lists all learning tasks belonging to a given user and skill.
 */
export async function listTasksBySkill(userId, skillId, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { tasks: [], error: clientError };

  try {
    const { data, error } = await client
      .from('learning_tasks')
      .select(TASK_COLUMNS)
      .eq('user_id', userId)
      .eq('skill_id', skillId)
      .order('deadline', { ascending: true });

    return { tasks: data || [], error: error ?? null };
  } catch (error) {
    logger.error('Failed to list tasks for skill:', error);
    return { tasks: [], error };
  }
}

/**
 * Computes completion statistics for a full 12-week plan.
 */
export function calculatePlanStats(tasks = []) {
  const total = tasks.length;
  const notStarted = tasks.filter((t) => t.status === 'Not Started').length;
  const inProgress = tasks.filter((t) => t.status === 'In Progress').length;
  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  return { total, notStarted, inProgress, completed, percentage };
}

/**
 * Computes completion statistics for a single week (1..12).
 */
export function calculateWeekStats(tasks = [], weekNumber = 1) {
  const weekTasks = tasks.filter((t) => t.week_number === weekNumber);
  const total = weekTasks.length;
  const completed = weekTasks.filter((t) => t.status === 'Completed').length;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  return { total, completed, percentage };
}

/**
 * Computes extended weekly summary (including pending count and user-driven status).
 * Never marks a week as completed merely because its deadline has passed.
 */
export function getWeekDetailsSummary(tasks = [], weekNumber = 1) {
  const weekTasks = tasks.filter((t) => t.week_number === weekNumber);
  const total = weekTasks.length;
  const completed = weekTasks.filter((t) => t.status === 'Completed').length;
  const inProgress = weekTasks.filter((t) => t.status === 'In Progress').length;
  const pending = total - completed;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  let status = 'Not Started';
  if (total > 0 && completed === total) {
    status = 'Completed';
  } else if (total > 0 && (inProgress > 0 || completed > 0)) {
    status = 'In Progress';
  }

  return {
    total,
    completed,
    inProgress,
    pending,
    percentage,
    status,
  };
}

/**
 * Counts remaining weeks out of 12 that are not yet completed by user tasks.
 */
export function countRemainingWeeks(tasks = []) {
  let remaining = 0;
  for (let weekNum = 1; weekNum <= 12; weekNum += 1) {
    const summary = getWeekDetailsSummary(tasks, weekNum);
    if (summary.status !== 'Completed') {
      remaining += 1;
    }
  }
  return remaining;
}
