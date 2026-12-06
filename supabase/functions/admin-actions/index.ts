import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  resolveWorkingServiceClient,
  verifySuperAdminRequest,
} from '../_shared/security.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    const serviceClient = await resolveWorkingServiceClient();
    const authResult = await verifySuperAdminRequest(req, serviceClient);

    if (!authResult.authorized) {
      const status = authResult.profile && authResult.profile.role !== 'super_admin' ? 403 : 401;
      return jsonResponse({ error: authResult.error || 'Unauthorized.' }, status);
    }

    const actorUserId = authResult.user?.id || null;
    const actorName = authResult.profile?.full_name || 'Super Admin';
    const actorEmail = authResult.profile?.email || '';

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || 'snapshot');

    if (action === 'set_monitored_learner') {
      const targetLearnerId = body?.targetLearnerId
        ? String(body.targetLearnerId)
        : null;

      await serviceClient
        .from('monitoring_settings')
        .upsert({
          id: 1,
          target_learner_id: targetLearnerId,
          updated_at: new Date().toISOString(),
        });

      await serviceClient.from('audit_events').insert({
        actor_user_id: actorUserId,
        actor_role: 'super_admin',
        actor_display_name: actorName,
        actor_email: actorEmail,
        event_type: 'admin.monitoring_target_updated',
        related_record_id: targetLearnerId,
        event_description: `Updated designated monitored learner (${targetLearnerId || 'auto'})`,
      });

      return jsonResponse({ success: true, targetLearnerId });
    }

    if (action === 'set_account_status') {
      const targetUserId = String(body?.targetUserId || '');
      const status = String(body?.accountStatus || '');
      if (!targetUserId || !['active', 'suspended'].includes(status)) {
        return jsonResponse({ error: 'Invalid user ID or account status.' }, 400);
      }
      if (actorUserId && targetUserId === actorUserId) {
        return jsonResponse({ error: 'You cannot suspend your own Super Admin account.' }, 400);
      }

      const { data: updated, error: updErr } = await serviceClient
        .from('profiles')
        .update({ account_status: status })
        .eq('id', targetUserId)
        .select('id, full_name, email, role, account_status')
        .single();

      if (updErr) {
        console.error('admin-actions set_account_status error:', updErr);
        return jsonResponse({ error: 'Unable to update user account status.' }, 400);
      }

      await serviceClient.from('audit_events').insert({
        actor_user_id: actorUserId,
        actor_role: 'super_admin',
        actor_display_name: actorName,
        actor_email: actorEmail,
        event_type: 'admin.account_status_updated',
        related_record_id: targetUserId,
        event_description: `Set account status for ${updated.full_name} to ${status}`,
      });

      return jsonResponse({ success: true, profile: updated });
    }

    // Default: full Super Admin snapshot from saved database records
    const [
      profilesRes,
      historyRes,
      eventsRes,
      settingsRes,
      skillsRes,
      plansRes,
      weeksRes,
      tasksRes,
      logsRes,
    ] = await Promise.all([
      serviceClient
        .from('profiles')
        .select(
          'id, full_name, email, role, account_status, learning_focus, weekly_goal_hours, created_at, updated_at, last_login_at'
        )
        .order('created_at', { ascending: false }),
      serviceClient
        .from('login_history')
        .select(
          'id, user_id, display_name, email, role, identity_verified, session_info, login_at, logout_at, expires_at, session_status'
        )
        .order('login_at', { ascending: false })
        .limit(500),
      serviceClient
        .from('audit_events')
        .select(
          'id, actor_user_id, actor_role, actor_display_name, actor_email, event_type, related_record_id, event_description, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(500),
      serviceClient
        .from('monitoring_settings')
        .select('id, target_learner_id, updated_at')
        .eq('id', 1)
        .maybeSingle(),
      serviceClient
        .from('skills')
        .select(
          'id, user_id, name, category, current_level, target_level, start_date, target_date, objective, status, progress_percentage, created_at, updated_at'
        )
        .order('created_at', { ascending: false }),
      serviceClient
        .from('learning_plans')
        .select(
          'id, user_id, skill_id, title, start_date, target_date, objective, created_at, updated_at'
        )
        .order('created_at', { ascending: false }),
      serviceClient
        .from('plan_weeks')
        .select(
          'id, plan_id, user_id, week_number, title, objective, topics, created_at, updated_at'
        )
        .order('week_number', { ascending: true }),
      serviceClient
        .from('learning_tasks')
        .select(
          'id, plan_id, user_id, skill_id, week_number, title, description, planned_date, deadline, priority, status, created_at, updated_at'
        )
        .order('deadline', { ascending: true }),
      serviceClient
        .from('daily_learning_logs')
        .select(
          'id, user_id, skill_id, task_id, log_date, topic_learned, duration_minutes, summary, difficulties, resource_url, evidence_url, task_status, created_at, updated_at'
        )
        .order('log_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    const firstErr =
      profilesRes.error ||
      skillsRes.error ||
      plansRes.error ||
      weeksRes.error ||
      tasksRes.error ||
      logsRes.error ||
      eventsRes.error;
    if (firstErr) {
      console.error('admin-actions query error:', firstErr);
      const rawMsg = String(firstErr.message || '').toLowerCase();
      const isPermDenied =
        firstErr.code === '42501' || rawMsg.includes('permission denied');
      return jsonResponse(
        {
          error: isPermDenied
            ? 'Administrative data access is missing server database permissions. Run migration 009_fix_super_admin_permissions.sql and redeploy Edge Functions.'
            : 'Unable to retrieve administrative records from the database.',
          code: isPermDenied ? 'ADMIN_DB_PERMISSION_DENIED' : 'ADMIN_DB_QUERY_ERROR',
        },
        500
      );
    }

    // Fallback if login_history hasn't had expires_at / session_status added yet
    let loginHistory = historyRes.data || [];
    if (historyRes.error) {
      const fb = await serviceClient
        .from('login_history')
        .select(
          'id, user_id, display_name, email, role, identity_verified, session_info, login_at, logout_at'
        )
        .order('login_at', { ascending: false })
        .limit(500);
      if (fb.error) {
        console.error('admin-actions login_history error:', fb.error);
      }
      loginHistory = fb.data || [];
    }

    return jsonResponse({
      profiles: profilesRes.data || [],
      loginHistory,
      auditEvents: eventsRes.data || [],
      monitoringSettings: settingsRes.data || { id: 1, target_learner_id: null },
      skills: skillsRes.data || [],
      plans: plansRes.data || [],
      weeks: weeksRes.data || [],
      tasks: tasksRes.data || [],
      dailyLogs: logsRes.data || [],
    });
  } catch (err) {
    console.error('admin-actions error:', err);
    return jsonResponse({ error: 'Unable to load Super Admin data.' }, 500);
  }
});
