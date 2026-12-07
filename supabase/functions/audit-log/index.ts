import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  resolveWorkingServiceClient,
  summarizeUserAgent,
  verifyAuthenticatedUser,
} from '../_shared/security.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const eventType = String(body?.eventType || '');
    const serviceClient = await resolveWorkingServiceClient();
    const sessionInfo = summarizeUserAgent(req);

    if (eventType === 'auth.login.failed') {
      const safeEmail = String(body?.email || '').trim().slice(0, 120);
      await serviceClient.from('audit_events').insert({
        actor_user_id: null,
        actor_role: 'anonymous',
        actor_display_name: safeEmail || 'Unknown',
        actor_email: safeEmail,
        event_type: 'auth.login.failed',
        event_description: safeEmail
          ? `Failed login attempt for ${safeEmail}`
          : 'Failed login attempt',
        metadata: { session_info: sessionInfo },
      });
      return jsonResponse({ logged: true });
    }

    const { user, profile, error, dbError } = await verifyAuthenticatedUser(req, serviceClient);
    if (dbError) {
      console.error('audit-log profile DB error:', dbError);
      return jsonResponse({ error: 'Database permission error while verifying user profile.' }, 500);
    }
    if (error || !user || !profile) {
      return jsonResponse({ error: error || 'Unauthorized.' }, 401);
    }

    const nowIso = new Date().toISOString();

    if (eventType === 'auth.login.success') {
      await serviceClient
        .from('profiles')
        .update({ last_login_at: nowIso })
        .eq('id', user.id);

      const { data: historyRow } = await serviceClient
        .from('login_history')
        .insert({
          user_id: user.id,
          display_name: profile.full_name,
          email: profile.email,
          role: profile.role,
          identity_verified: true,
          session_info: `${profile.role === 'super_admin' ? 'Super Admin' : profile.role === 'professor' ? 'Professor Account' : 'Learner'} · ${sessionInfo}`,
          login_at: nowIso,
        })
        .select('id')
        .single();

      await serviceClient.from('audit_events').insert({
        actor_user_id: user.id,
        actor_role: profile.role,
        actor_display_name: profile.full_name,
        actor_email: profile.email,
        event_type: 'auth.login.success',
        related_record_id: historyRow?.id || null,
        event_description: `${profile.role === 'super_admin' ? 'Super Admin' : profile.role === 'professor' ? 'Professor' : 'Learner'} signed in: ${profile.full_name}`,
        metadata: { session_info: sessionInfo },
      });

      return jsonResponse({ logged: true, loginHistoryId: historyRow?.id || null });
    }

    if (eventType === 'auth.logout') {
      const loginHistoryId = body?.loginHistoryId ? String(body.loginHistoryId) : null;
      if (loginHistoryId) {
        const upd = await serviceClient
          .from('login_history')
          .update({ logout_at: nowIso, session_status: 'signed_out' })
          .eq('id', loginHistoryId)
          .eq('user_id', user.id);
        if (upd.error) {
          await serviceClient
            .from('login_history')
            .update({ logout_at: nowIso })
            .eq('id', loginHistoryId)
            .eq('user_id', user.id);
        }
      } else {
        const { data: latest } = await serviceClient
          .from('login_history')
          .select('id')
          .eq('user_id', user.id)
          .is('logout_at', null)
          .order('login_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (latest?.id) {
          const upd = await serviceClient
            .from('login_history')
            .update({ logout_at: nowIso, session_status: 'signed_out' })
            .eq('id', latest.id);
          if (upd.error) {
            await serviceClient
              .from('login_history')
              .update({ logout_at: nowIso })
              .eq('id', latest.id);
          }
        }
      }

      await serviceClient.from('audit_events').insert({
        actor_user_id: user.id,
        actor_role: profile.role,
        actor_display_name: profile.full_name,
        actor_email: profile.email,
        event_type: 'auth.logout',
        related_record_id: loginHistoryId,
        event_description: `${profile.full_name} signed out`,
      });

      return jsonResponse({ logged: true });
    }

    return jsonResponse({ error: 'Unsupported audit event type.' }, 400);
  } catch (err) {
    console.error('audit-log error:', err);
    return jsonResponse({ error: 'Unable to record audit event.' }, 500);
  }
});
