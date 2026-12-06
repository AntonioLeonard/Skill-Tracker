import { getSupabaseClient } from './supabaseClient.js';
import { invokeEdgeFunction } from './roleAuthService.js';

/**
 * Strictly read-only Professor Monitoring service.
 * Exposes NO write/create/update/delete operations.
 */
export async function fetchProfessorMonitoringSnapshot(
  { professorToken = '', accessToken = '', clientOverride = null, fetchImpl = globalThis.fetch } = {}
) {
  if (professorToken) {
    const { data, error } = await invokeEdgeFunction(
      'professor-monitor',
      {
        method: 'POST',
        professorToken,
        body: { action: 'snapshot' },
      },
      fetchImpl
    );

    if (error) {
      return { snapshot: null, error };
    }
    return { snapshot: data, error: null };
  }

  // Individual Professor Supabase Auth account (read-only via RLS)
  if (accessToken) {
    const edgeRes = await invokeEdgeFunction(
      'professor-monitor',
      {
        method: 'POST',
        accessToken,
        body: { action: 'snapshot' },
      },
      fetchImpl
    );
    if (!edgeRes.error && edgeRes.data) {
      return { snapshot: edgeRes.data, error: null };
    }
  }

  const client = clientOverride || getSupabaseClient();
  if (!client) {
    return {
      snapshot: null,
      error: new Error('Supabase client is not initialized.'),
    };
  }

  try {
    const [profilesRes, skillsRes, plansRes, weeksRes, tasksRes, logsRes, eventsRes] =
      await Promise.all([
        client
          .from('profiles')
          .select('id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at')
          .limit(1)
          .maybeSingle(),
        client
          .from('skills')
          .select('id, user_id, name, category, current_level, target_level, start_date, target_date, objective, status, progress_percentage, created_at, updated_at')
          .order('created_at', { ascending: false }),
        client
          .from('learning_plans')
          .select('id, user_id, skill_id, title, start_date, target_date, objective, created_at, updated_at')
          .order('created_at', { ascending: false }),
        client
          .from('plan_weeks')
          .select('id, plan_id, user_id, week_number, title, objective, topics, created_at, updated_at')
          .order('week_number', { ascending: true }),
        client
          .from('learning_tasks')
          .select('id, plan_id, user_id, skill_id, week_number, title, description, planned_date, deadline, priority, status, created_at, updated_at')
          .order('deadline', { ascending: true }),
        client
          .from('daily_learning_logs')
          .select('id, user_id, skill_id, task_id, log_date, topic_learned, duration_minutes, summary, difficulties, resource_url, evidence_url, task_status, created_at, updated_at')
          .order('log_date', { ascending: false })
          .order('created_at', { ascending: false }),
        client
          .from('audit_events')
          .select('id, actor_user_id, actor_role, actor_display_name, event_type, related_record_id, event_description, created_at')
          .order('created_at', { ascending: false })
          .limit(40),
      ]);

    const firstError =
      skillsRes.error ||
      plansRes.error ||
      weeksRes.error ||
      tasksRes.error ||
      logsRes.error;
    if (firstError) {
      return { snapshot: null, error: firstError };
    }

    return {
      snapshot: {
        learner: profilesRes.data || null,
        skills: skillsRes.data || [],
        plans: plansRes.data || [],
        weeks: weeksRes.data || [],
        tasks: tasksRes.data || [],
        dailyLogs: logsRes.data || [],
        activities: eventsRes.data || [],
      },
      error: null,
    };
  } catch (error) {
    return { snapshot: null, error };
  }
}
