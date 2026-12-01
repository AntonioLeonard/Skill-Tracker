import { getSupabaseClient } from './supabaseClient.js';
import { syncSkillProgressFromTasks } from './skillService.js';
import { updateTask } from './plannerService.js';
import { logger } from '../utils/logger.js';

const TABLE_NAME = 'daily_learning_logs';
const LOG_COLUMNS =
  'id, user_id, skill_id, task_id, log_date, topic_learned, duration_minutes, summary, difficulties, resource_url, evidence_url, task_status, created_at, updated_at';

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
 * Translates raw Supabase / PostgREST errors for daily logs into friendly UI messages.
 */
export function formatDailyLogErrorMessage(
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
    return 'Daily progress tables are not set up in Supabase yet. Please run supabase/schema.sql in your Supabase SQL Editor.';
  }

  if (code === '23505' || rawMessage.includes('duplicate')) {
    return 'Duplicate entry: you already logged this task or topic for this skill on the selected date.';
  }

  if (
    code === '42501' ||
    rawMessage.includes('row-level security') ||
    rawMessage.includes('permission denied')
  ) {
    return `You do not have permission to ${action}. Please sign in again and retry.`;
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

function mapLogPayloadToRow(payload) {
  return {
    skill_id: payload.skillId,
    task_id: payload.taskId || null,
    log_date: payload.logDate,
    topic_learned: payload.topicLearned.trim(),
    duration_minutes: Number(payload.durationMinutes),
    summary: payload.summary.trim(),
    difficulties: String(payload.difficulties || '').trim(),
    resource_url: String(payload.resourceUrl || '').trim(),
    evidence_url: String(payload.evidenceUrl || '').trim(),
    task_status: payload.taskStatus || 'In Progress',
  };
}

/**
 * Checks whether a daily log entry duplicates an existing record for the same
 * date, skill, and task (or topic when no task is attached).
 */
export function isDuplicateDailyLog(
  existingLogs = [],
  { logDate, skillId, taskId = null, topicLearned = '', excludeId = null }
) {
  const normalizedTopic = String(topicLearned || '').trim().toLowerCase();
  const normalizedTaskId = taskId || null;

  return existingLogs.some((log) => {
    if (excludeId && log.id === excludeId) {
      return false;
    }
    if (log.log_date !== logDate || log.skill_id !== skillId) {
      return false;
    }

    if (normalizedTaskId) {
      return log.task_id === normalizedTaskId;
    }

    return (
      !log.task_id &&
      String(log.topic_learned || '').trim().toLowerCase() === normalizedTopic
    );
  });
}

/**
 * Lists all daily learning logs for the authenticated user, newest first.
 */
export async function listDailyLogs(userId, clientOverride = null) {
  if (!userId) {
    return { logs: [], error: new Error('Authenticated user ID is required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { logs: [], error: clientError };

  try {
    const { data, error } = await client
      .from(TABLE_NAME)
      .select(LOG_COLUMNS)
      .eq('user_id', userId)
      .order('log_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Failed to list daily logs:', error);
    }

    return { logs: data || [], error: error ?? null };
  } catch (error) {
    logger.error('Failed to list daily logs:', error);
    return { logs: [], error };
  }
}

/**
 * Creates a daily learning record, prevents duplicates, optionally updates
 * the associated task status, and recalculates the associated skill's progress.
 */
export async function createDailyLog(
  userId,
  payload,
  existingLogs = [],
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { log: null, updatedTask: null, syncedSkill: null, error: clientError };
  }

  if (isDuplicateDailyLog(existingLogs, payload)) {
    return {
      log: null,
      updatedTask: null,
      syncedSkill: null,
      error: new Error(
        'Duplicate entry: you already logged this task or topic for this skill on the selected date.'
      ),
    };
  }

  try {
    const row = {
      user_id: userId,
      ...mapLogPayloadToRow(payload),
    };

    const { data: createdLog, error: insertError } = await client
      .from(TABLE_NAME)
      .insert(row)
      .select(LOG_COLUMNS)
      .single();

    if (insertError) {
      logger.error('Failed to create daily log:', insertError);
      const isUniqueViolation =
        insertError.code === '23505' ||
        String(insertError.message || '').toLowerCase().includes('duplicate');
      return {
        log: null,
        updatedTask: null,
        syncedSkill: null,
        error: isUniqueViolation
          ? new Error(
              'Duplicate entry: a record for this skill and task/topic already exists on this date.'
            )
          : insertError,
      };
    }

    let updatedTask = null;
    let syncedSkill = null;

    if (row.task_id) {
      const taskRes = await updateTask(
        row.task_id,
        userId,
        { status: row.task_status },
        client
      );
      updatedTask = taskRes.task;

      const syncRes = await syncSkillProgressFromTasks(
        userId,
        row.skill_id,
        client
      );
      syncedSkill = syncRes.skill;
    }

    return {
      log: createdLog,
      updatedTask,
      syncedSkill,
      error: null,
    };
  } catch (error) {
    logger.error('Failed to create daily log:', error);
    return { log: null, updatedTask: null, syncedSkill: null, error };
  }
}

/**
 * Updates an existing daily learning record, prevents duplicates, optionally
 * updates the linked task status, and recalculates the associated skill's progress.
 */
export async function updateDailyLog(
  logId,
  userId,
  payload,
  existingLogs = [],
  clientOverride = null
) {
  if (!userId || !logId) {
    return {
      log: null,
      updatedTask: null,
      syncedSkill: null,
      error: new Error('Log ID and user ID are required.'),
    };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { log: null, updatedTask: null, syncedSkill: null, error: clientError };
  }

  if (isDuplicateDailyLog(existingLogs, { ...payload, excludeId: logId })) {
    return {
      log: null,
      updatedTask: null,
      syncedSkill: null,
      error: new Error(
        'Duplicate entry: you already logged this task or topic for this skill on the selected date.'
      ),
    };
  }

  try {
    const patch = mapLogPayloadToRow(payload);

    const { data: updatedLog, error: updateError } = await client
      .from(TABLE_NAME)
      .update(patch)
      .eq('id', logId)
      .eq('user_id', userId)
      .select(LOG_COLUMNS)
      .single();

    if (updateError) {
      logger.error('Failed to update daily log:', updateError);
      const isUniqueViolation =
        updateError.code === '23505' ||
        String(updateError.message || '').toLowerCase().includes('duplicate');
      return {
        log: null,
        updatedTask: null,
        syncedSkill: null,
        error: isUniqueViolation
          ? new Error(
              'Duplicate entry: a record for this skill and task/topic already exists on this date.'
            )
          : updateError,
      };
    }

    let updatedTask = null;
    let syncedSkill = null;

    if (patch.task_id) {
      const taskRes = await updateTask(
        patch.task_id,
        userId,
        { status: patch.task_status },
        client
      );
      updatedTask = taskRes.task;

      const syncRes = await syncSkillProgressFromTasks(
        userId,
        patch.skill_id,
        client
      );
      syncedSkill = syncRes.skill;
    }

    return {
      log: updatedLog,
      updatedTask,
      syncedSkill,
      error: null,
    };
  } catch (error) {
    logger.error('Failed to update daily log:', error);
    return { log: null, updatedTask: null, syncedSkill: null, error };
  }
}

/**
 * Deletes a daily learning record owned by the user.
 */
export async function deleteDailyLog(logId, userId, clientOverride = null) {
  if (!userId || !logId) {
    return { error: new Error('Log ID and user ID are required.') };
  }
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { error: clientError };

  try {
    const { error } = await client
      .from(TABLE_NAME)
      .delete()
      .eq('id', logId)
      .eq('user_id', userId);

    if (error) {
      logger.error('Failed to delete daily log:', error);
    }

    return { error: error ?? null };
  } catch (error) {
    logger.error('Failed to delete daily log:', error);
    return { error };
  }
}

/**
 * Formats minutes into a compact readable duration string.
 */
export function formatDuration(minutes = 0) {
  const mins = Number(minutes) || 0;
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

/**
 * Computes summary statistics across daily learning logs.
 */
export function calculateDailyLogStats(logs = []) {
  const totalSessions = logs.length;
  const totalMinutes = logs.reduce(
    (sum, log) => sum + Number(log.duration_minutes || 0),
    0
  );
  const activeDays = new Set(logs.map((log) => log.log_date)).size;

  return {
    totalSessions,
    totalMinutes,
    activeDays,
  };
}

/**
 * Groups daily learning logs by ISO date string (YYYY-MM-DD).
 */
export function groupLogsByDate(logs = []) {
  const map = new Map();
  for (const log of logs) {
    const key = log.log_date;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(log);
  }
  return map;
}
