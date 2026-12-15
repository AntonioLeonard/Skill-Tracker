import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  classifyDbError,
  resolveWorkingServiceClient,
  verifyAuthenticatedUser,
  verifyProfessorToken,
} from '../_shared/security.ts';

function buildDbErrorResponse(
  dbErr: { code?: string; message?: string },
  fallbackMessage: string
) {
  const kind = classifyDbError(dbErr);
  if (kind === 'permission_denied') {
    return jsonResponse(
      {
        error:
          'Professor monitoring is missing server database permissions. Run migration 009_fix_super_admin_permissions.sql and redeploy Edge Functions.',
        code: 'PROFESSOR_DB_PERMISSION_DENIED',
      },
      500
    );
  }
  if (kind === 'schema_missing') {
    return jsonResponse(
      {
        error:
          'Professor monitoring tables or columns are missing. Run migrations 007–009 (or supabase/schema.sql) in Supabase SQL Editor.',
        code: 'PROFESSOR_DB_SCHEMA_MISSING',
      },
      500
    );
  }
  if (kind === 'invalid_service_key') {
    return jsonResponse(
      {
        error:
          'Edge Function server API key is invalid or legacy keys are disabled. Configure SB_SECRET_KEY in Supabase Edge Function secrets and redeploy.',
        code: 'PROFESSOR_SERVICE_KEY_INVALID',
      },
      500
    );
  }
  return jsonResponse(
    {
      error: fallbackMessage,
      code: 'PROFESSOR_DB_QUERY_ERROR',
    },
    500
  );
}

Deno.serve(async (req: Request) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  // Strictly read-only: reject any write-oriented HTTP methods
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ error: 'Read-only endpoint: writes are forbidden.' }, 405);
  }

  try {
    const serviceClient = await resolveWorkingServiceClient();
    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body?.action && body.action !== 'snapshot') {
        return jsonResponse(
          { error: 'Professors have strictly read-only monitoring access.' },
          403
        );
      }
    }

    const profToken = (req.headers.get('x-professor-token') || '').trim();

    if (profToken) {
      const { session, error: tokenErr, dbError } = await verifyProfessorToken(
        profToken,
        serviceClient
      );
      if (dbError) {
        console.error('professor-monitor token DB error:', dbError);
        return buildDbErrorResponse(
          dbError,
          'Unable to verify professor session due to a database error.'
        );
      }
      if (!session) {
        return jsonResponse(
          { error: tokenErr || 'Invalid or expired professor session.' },
          401
        );
      }
    } else {
      const { user, profile, error: authErr, dbError } = await verifyAuthenticatedUser(
        req,
        serviceClient
      );
      if (dbError) {
        console.error('professor-monitor profile DB error:', dbError);
        return buildDbErrorResponse(
          dbError,
          'Unable to verify professor profile due to a database error.'
        );
      }
      if (!user || !profile) {
        return jsonResponse(
          { error: authErr || 'Invalid or expired professor session.' },
          401
        );
      }
      if (profile.account_status !== 'active') {
        return jsonResponse(
          { error: authErr || 'Account is suspended.' },
          403
        );
      }
      if (profile.role !== 'professor' && profile.role !== 'super_admin') {
        return jsonResponse(
          { error: 'Professor authorization is required to access monitoring data.' },
          403
        );
      }
    }

    // Resolve exactly one designated learner for the Professor workspace.
    // A configured Super Admin target is authoritative. If none is configured,
    // use the oldest active learner account so newly registered accounts never
    // silently replace the original monitored learner.
    const { data: monitoringSettings, error: settingsErr } = await serviceClient
      .from('monitoring_settings')
      .select('target_learner_id')
      .eq('id', 1)
      .maybeSingle();

    if (settingsErr) {
      console.error('professor-monitor monitoring settings lookup error:', settingsErr);
      return buildDbErrorResponse(
        settingsErr,
        'Unable to resolve the designated learner for Professor monitoring.'
      );
    }

    const profileFields = 'id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at';
    let selectedLearner = null;
    const configuredLearnerId = monitoringSettings?.target_learner_id || null;

    if (configuredLearnerId) {
      const { data, error } = await serviceClient
        .from('profiles')
        .select(profileFields)
        .eq('id', configuredLearnerId)
        .eq('role', 'learner')
        .eq('account_status', 'active')
        .maybeSingle();
      if (error) {
        console.error('professor-monitor designated learner lookup error:', error);
        return buildDbErrorResponse(error, 'Unable to load the designated learner profile.');
      }
      selectedLearner = data;
    }

    if (!selectedLearner) {
      const { data, error } = await serviceClient
        .from('profiles')
        .select(profileFields)
        .eq('role', 'learner')
        .eq('account_status', 'active')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) {
        console.error('professor-monitor first learner lookup error:', error);
        return buildDbErrorResponse(error, 'Unable to load the first learner profile.');
      }
      selectedLearner = data;
    }

    const learnerId = selectedLearner?.id || null;

    if (!learnerId) {
      return jsonResponse({
        learner: null,
        skills: [],
        plans: [],
        weeks: [],
        tasks: [],
        dailyLogs: [],
        activities: [],
      });
    }

    const [learnerRes, skillsRes, plansRes, weeksRes, tasksRes, logsRes, eventsRes] =
      await Promise.all([
        serviceClient
          .from('skills')
          .select('id, user_id, name, category, current_level, target_level, start_date, target_date, objective, status, progress_percentage, created_at, updated_at')
          .eq('user_id', learnerId)
          .order('created_at', { ascending: false }),
        serviceClient
          .from('learning_plans')
          .select('id, user_id, skill_id, title, start_date, target_date, objective, created_at, updated_at')
          .eq('user_id', learnerId)
          .order('created_at', { ascending: false }),
        serviceClient
          .from('plan_weeks')
          .select('id, plan_id, user_id, week_number, title, objective, topics, created_at, updated_at')
          .eq('user_id', learnerId)
          .order('week_number', { ascending: true }),
        serviceClient
          .from('learning_tasks')
          .select('id, plan_id, user_id, skill_id, week_number, title, description, planned_date, deadline, priority, status, created_at, updated_at')
          .eq('user_id', learnerId)
          .order('deadline', { ascending: true }),
        serviceClient
          .from('daily_learning_logs')
          .select('id, user_id, skill_id, task_id, log_date, topic_learned, duration_minutes, summary, difficulties, resource_url, evidence_url, task_status, created_at, updated_at')
          .eq('user_id', learnerId)
          .order('log_date', { ascending: false })
          .order('created_at', { ascending: false }),
        serviceClient
          .from('audit_events')
          .select('id, actor_user_id, actor_role, actor_display_name, event_type, related_record_id, event_description, created_at')
          .eq('actor_user_id', learnerId)
          .not('event_type', 'like', 'auth.%')
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

    const firstErr =
      skillsRes.error ||
      plansRes.error ||
      weeksRes.error ||
      tasksRes.error ||
      logsRes.error ||
      eventsRes.error;
    if (firstErr) {
      console.error('professor-monitor query error:', firstErr);
      return buildDbErrorResponse(
        firstErr,
        'Unable to retrieve monitoring records from the database.'
      );
    }

    return jsonResponse({
      learners: learners || [],
      learner: selectedLearner,
      skills: skillsRes.data || [],
      plans: plansRes.data || [],
      weeks: weeksRes.data || [],
      tasks: tasksRes.data || [],
      dailyLogs: logsRes.data || [],
      activities: eventsRes.data || [],
    });
  } catch (err) {
    console.error('professor-monitor error:', err);
    return jsonResponse({ error: 'Unable to load monitoring snapshot.' }, 500);
  }
});
