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
    let requestedLearnerId: string | null = null;

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      requestedLearnerId = typeof body?.learnerId === 'string' ? body.learnerId.trim() : null;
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

    // List every third-level learner account for the Professor's directory.
    // The service client is only reached after the professor session is verified above.
    const { data: learners, error: learnersErr } = await serviceClient
      .from('profiles')
      .select('id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at')
      .eq('role', 'learner')
      .eq('account_status', 'active')
      .order('full_name', { ascending: true });

    if (learnersErr) {
      console.error('professor-monitor learner directory lookup error:', learnersErr);
      return buildDbErrorResponse(
        learnersErr,
        'Unable to load learner accounts for Professor monitoring.'
      );
    }

    const learnerId = requestedLearnerId || learners?.[0]?.id || null;
    const selectedLearner = (learners || []).find((item) => item.id === learnerId) || null;

    if (requestedLearnerId && !selectedLearner) {
      return jsonResponse({ error: 'The selected learner is unavailable or inactive.' }, 404);
    }

    if (!learnerId || !selectedLearner) {
      return jsonResponse({
        learners: learners || [],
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
          .from('profiles')
          .select('id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at')
          .eq('id', learnerId)
          .maybeSingle(),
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
      learnerRes.error ||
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
      learner: learnerRes.data || selectedLearner,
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
