import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const TABLE_NAME = 'skills';
const SKILL_COLUMNS =
  'id, user_id, name, category, current_level, target_level, start_date, target_date, objective, status, progress_percentage, created_at, updated_at';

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

/**
 * Translates raw Supabase / PostgREST errors into clear user-facing messages.
 */
export function formatSkillErrorMessage(error, action = 'complete this action') {
  const code = String(error?.code || '').toUpperCase();
  const rawMessage = String(error?.message || '').toLowerCase();

  if (
    code === 'PGRST205' ||
    rawMessage.includes('schema cache') ||
    rawMessage.includes('could not find the table') ||
    rawMessage.includes('relation "public.skills" does not exist')
  ) {
    return 'Skills database setup is incomplete. Please run supabase/schema.sql in your Supabase SQL Editor and refresh the schema cache.';
  }

  if (
    code === '42501' ||
    rawMessage.includes('row-level security') ||
    rawMessage.includes('permission denied') ||
    rawMessage.includes('jwt')
  ) {
    return `You do not have permission to ${action}. Please sign in again and try once more.`;
  }

  if (code === '23514' || rawMessage.includes('check constraint')) {
    return 'Please review your skill details—some fields (such as dates or progress percentage) did not meet the required constraints.';
  }

  if (
    rawMessage.includes('failed to fetch') ||
    rawMessage.includes('network') ||
    rawMessage.includes('timeout')
  ) {
    return `Unable to ${action} due to a network error. Please check your connection and try again.`;
  }

  if (rawMessage.includes('not initialized')) {
    return 'Database connection is not ready yet. Please verify your Supabase configuration.';
  }

  return `Unable to ${action}. Please try again.`;
}

function mapSkillPayloadToRow(payload) {
  return {
    name: payload.name.trim(),
    category: payload.category.trim(),
    current_level: payload.currentLevel,
    target_level: payload.targetLevel,
    start_date: payload.startDate,
    target_date: payload.targetDate,
    objective: (payload.objective || '').trim(),
    status: payload.status || 'in_progress',
    progress_percentage: Number(payload.progressPercentage ?? 0),
  };
}

/**
 * Lists all skills owned by the authenticated user.
 */
export async function listSkills(userId, clientOverride = null) {
  if (!userId) {
    return { skills: [], error: new Error('Authenticated user ID is required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { skills: [], error: clientError };

  try {
    const { data, error } = await client
      .from(TABLE_NAME)
      .select(SKILL_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Failed to list skills:', error);
      return { skills: [], error };
    }

    return { skills: data || [], error: null };
  } catch (error) {
    logger.error('Failed to list skills:', error);
    return { skills: [], error };
  }
}

/**
 * Retrieves a single skill by ID for the authenticated user.
 */
export async function getSkillById(skillId, userId, clientOverride = null) {
  if (!userId || !skillId) {
    return { skill: null, error: new Error('Skill ID and user ID are required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { skill: null, error: clientError };

  try {
    const { data, error } = await client
      .from(TABLE_NAME)
      .select(SKILL_COLUMNS)
      .eq('id', skillId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      logger.error('Failed to fetch skill:', error);
      return { skill: null, error };
    }

    return { skill: data ?? null, error: null };
  } catch (error) {
    logger.error('Failed to fetch skill:', error);
    return { skill: null, error };
  }
}

/**
 * Creates a new skill associated with the authenticated user.
 */
export async function createSkill(userId, payload, clientOverride = null) {
  if (!userId) {
    return { skill: null, error: new Error('Authenticated user ID is required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { skill: null, error: clientError };

  try {
    const row = {
      user_id: userId,
      ...mapSkillPayloadToRow(payload),
    };

    const { data, error } = await client
      .from(TABLE_NAME)
      .insert(row)
      .select(SKILL_COLUMNS)
      .single();

    if (error) {
      logger.error('Failed to create skill:', error);
      return { skill: null, error };
    }

    return { skill: data, error: null };
  } catch (error) {
    logger.error('Failed to create skill:', error);
    return { skill: null, error };
  }
}

/**
 * Updates an existing skill owned by the authenticated user.
 */
export async function updateSkill(
  skillId,
  userId,
  payload,
  clientOverride = null
) {
  if (!userId || !skillId) {
    return { skill: null, error: new Error('Skill ID and user ID are required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { skill: null, error: clientError };

  try {
    const patch = mapSkillPayloadToRow(payload);

    const { data, error } = await client
      .from(TABLE_NAME)
      .update(patch)
      .eq('id', skillId)
      .eq('user_id', userId)
      .select(SKILL_COLUMNS)
      .single();

    if (error) {
      logger.error('Failed to update skill:', error);
      return { skill: null, error };
    }

    return { skill: data, error: null };
  } catch (error) {
    logger.error('Failed to update skill:', error);
    return { skill: null, error };
  }
}

/**
 * Deletes a skill owned by the authenticated user.
 */
export async function deleteSkill(skillId, userId, clientOverride = null) {
  if (!userId || !skillId) {
    return { error: new Error('Skill ID and user ID are required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { error: clientError };

  try {
    const { error } = await client
      .from(TABLE_NAME)
      .delete()
      .eq('id', skillId)
      .eq('user_id', userId);

    if (error) {
      logger.error('Failed to delete skill:', error);
    }

    return { error: error ?? null };
  } catch (error) {
    logger.error('Failed to delete skill:', error);
    return { error };
  }
}

/**
 * Pure search & filter helper for skills lists.
 */
export function filterSkills(
  skills = [],
  { query = '', category = 'all', status = 'all', level = 'all' } = {}
) {
  const normalizedQuery = query.trim().toLowerCase();

  return skills.filter((skill) => {
    if (category !== 'all' && skill.category !== category) {
      return false;
    }
    if (status !== 'all' && skill.status !== status) {
      return false;
    }
    if (level !== 'all' && skill.current_level !== level) {
      return false;
    }
    if (normalizedQuery) {
      const haystack = `${skill.name} ${skill.category} ${skill.objective || ''}`.toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Computes completion percentage from a skill's tasks (completed / total * 100).
 */
export function calculateSkillProgressFromTasks(tasks = []) {
  const totalTasks = tasks.length;
  if (totalTasks === 0) {
    return { totalTasks: 0, completedTasks: 0, progressPercentage: 0 };
  }

  const completedTasks = tasks.filter(
    (task) => task.status === 'Completed'
  ).length;
  const progressPercentage = Math.round((completedTasks / totalTasks) * 100);

  return { totalTasks, completedTasks, progressPercentage };
}

/**
 * Recalculates a skill's progress_percentage from its learning_tasks
 * and persists the updated value to public.skills.
 */
export async function syncSkillProgressFromTasks(
  userId,
  skillId,
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return {
      skill: null,
      totalTasks: 0,
      completedTasks: 0,
      progressPercentage: 0,
      error: clientError,
    };
  }

  try {
    const { data: tasks, error: tasksError } = await client
      .from('learning_tasks')
      .select('id, status')
      .eq('user_id', userId)
      .eq('skill_id', skillId);

    if (tasksError) {
      return {
        skill: null,
        totalTasks: 0,
        completedTasks: 0,
        progressPercentage: 0,
        error: tasksError,
      };
    }

    const stats = calculateSkillProgressFromTasks(tasks || []);
    const patch = { progress_percentage: stats.progressPercentage };

    if (stats.totalTasks > 0) {
      if (stats.progressPercentage === 100) {
        patch.status = 'completed';
      } else if (stats.progressPercentage > 0) {
        patch.status = 'in_progress';
      }
    }

    const { data: updatedSkill, error: updateError } = await client
      .from(TABLE_NAME)
      .update(patch)
      .eq('id', skillId)
      .eq('user_id', userId)
      .select(SKILL_COLUMNS)
      .single();

    return {
      skill: updatedSkill ?? null,
      ...stats,
      error: updateError ?? null,
    };
  } catch (error) {
    logger.error('Failed to sync skill progress from tasks:', error);
    return {
      skill: null,
      totalTasks: 0,
      completedTasks: 0,
      progressPercentage: 0,
      error,
    };
  }
}
