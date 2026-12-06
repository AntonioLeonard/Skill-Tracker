import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  resolveWorkingServiceClient,
  verifyAuthenticatedUser,
  verifyProfessorToken,
} from '../_shared/security.ts';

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

    const profToken = req.headers.get('x-professor-token') || '';
    let authorized = false;

    if (profToken) {
      const { session } = await verifyProfessorToken(profToken, serviceClient);
      if (session) authorized = true;
    } else {
      const { profile } = await verifyAuthenticatedUser(req, serviceClient);
      if (profile && (profile.role === 'professor' || profile.role === 'super_admin')) {
        authorized = true;
      }
    }

    if (!authorized) {
      return jsonResponse({ error: 'Unauthorized professor monitoring session.' }, 401);
    }

    // Resolve designated monitored learner
    const { data: setting } = await serviceClient
      .from('monitoring_settings')
      .select('target_learner_id')
      .eq('id', 1)
      .maybeSingle();

    let learnerId = setting?.target_learner_id || null;
    if (!learnerId) {
      const { data: firstLearner, error: flErr } = await serviceClient
        .from('profiles')
        .select('id')
        .eq('role', 'learner')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (flErr) {
        console.error('professor-monitor profiles lookup error:', flErr);
        return jsonResponse({ error: 'Unable to load monitored learner profile.' }, 500);
      }
      learnerId = firstLearner?.id || null;
    }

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
      logsRes.error;
    if (firstErr) {
      console.error('professor-monitor query error:', firstErr);
      return jsonResponse({ error: 'Unable to retrieve monitoring records from the database.' }, 500);
    }

    return jsonResponse({
      learner: learnerRes.data || null,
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
