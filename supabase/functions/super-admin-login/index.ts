import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  checkRateLimit,
  classifyDbError,
  clearRateLimit,
  generateOpaqueToken,
  getClientScopeKey,
  getEnv,
  recordFailedAttempt,
  resolveWorkingServiceClient,
  sha256Hex,
  signRoleToken,
  summarizeUserAgent,
  timingSafeEqual,
  verifySuperAdminToken,
} from '../_shared/security.ts';

const SESSION_TTL_HOURS = 4;

Deno.serve(async (req: Request) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || 'login');
    const serviceClient = await resolveWorkingServiceClient();

    if (action === 'verify') {
      const token = String(body?.token || req.headers.get('x-admin-token') || '');
      const { session, error } = await verifySuperAdminToken(token, serviceClient);
      if (error || !session) {
        return jsonResponse({ valid: false, error: error || 'Invalid session.' }, 401);
      }
      return jsonResponse({
        valid: true,
        role: 'super_admin',
        displayName: 'Super Admin',
        expiresAt: session.expires_at,
        loginHistoryId: session.login_history_id,
      });
    }

    if (action === 'logout') {
      const token = String(body?.token || req.headers.get('x-admin-token') || '');
      const { session } = await verifySuperAdminToken(token, serviceClient);
      if (session) {
        const nowIso = new Date().toISOString();
        if (session.id) {
          await serviceClient
            .from('super_admin_sessions')
            .update({ revoked_at: nowIso })
            .eq('id', session.id);
        }

        if (session.login_history_id) {
          await serviceClient
            .from('login_history')
            .update({ logout_at: nowIso, session_status: 'signed_out' })
            .eq('id', session.login_history_id);
        }

        await serviceClient.from('audit_events').insert({
          actor_user_id: null,
          actor_role: 'super_admin',
          actor_display_name: 'Super Admin',
          actor_email: '',
          event_type: 'auth.logout',
          related_record_id: session.login_history_id || session.id || null,
          event_description: 'Super Admin signed out',
        });
      }
      return jsonResponse({ success: true });
    }

    // Default action: password-only login (no email or username required)
    const password = String(body?.password || '');
    if (!password) {
      return jsonResponse({ error: 'Password is required.' }, 400);
    }

    const expectedPassword = getEnv('SUPER_ADMIN_PASSWORD');
    if (!expectedPassword) {
      return jsonResponse(
        {
          error:
            'Super Admin authentication is not configured on the server (missing SUPER_ADMIN_PASSWORD secret).',
        },
        503
      );
    }

    const scopeKey = await getClientScopeKey(req, 'super_admin');
    const rateCheck = await checkRateLimit(serviceClient, scopeKey);
    if (rateCheck.blocked) {
      const mins = Math.max(1, Math.ceil(rateCheck.retryAfterSeconds / 60));
      return jsonResponse(
        {
          error: `Too many failed Super Admin login attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`,
        },
        429
      );
    }

    const sessionInfo = summarizeUserAgent(req);
    if (!timingSafeEqual(password, expectedPassword)) {
      await recordFailedAttempt(serviceClient, scopeKey);
      await serviceClient.from('audit_events').insert({
        actor_user_id: null,
        actor_role: 'anonymous',
        actor_display_name: 'Super Admin Attempt',
        actor_email: '',
        event_type: 'auth.login.failed',
        event_description: 'Failed Super Admin password verification attempt',
        metadata: { role_attempted: 'super_admin', session_info: sessionInfo },
      });
      return jsonResponse({ error: 'Incorrect Super Admin password.' }, 401);
    }

    await clearRateLimit(serviceClient, scopeKey);

    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtDate = new Date(now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);
    const expiresAt = expiresAtDate.toISOString();

    let loginHistoryId: string | null = null;
    const historyInsert = await serviceClient
      .from('login_history')
      .insert({
        user_id: null,
        display_name: 'Super Admin (Owner)',
        email: '',
        role: 'super_admin',
        identity_verified: true,
        session_info: `Password-Only Super Admin · ${sessionInfo}`,
        login_at: nowIso,
        expires_at: expiresAt,
        session_status: 'active',
      })
      .select('id')
      .single();

    if (!historyInsert.error && historyInsert.data?.id) {
      loginHistoryId = historyInsert.data.id;
    } else {
      // Fallback if migration 008 columns (expires_at, session_status) not yet applied
      const fallbackHistory = await serviceClient
        .from('login_history')
        .insert({
          user_id: null,
          display_name: 'Super Admin (Owner)',
          email: '',
          role: 'super_admin',
          identity_verified: true,
          session_info: `Password-Only Super Admin · ${sessionInfo}`,
          login_at: nowIso,
        })
        .select('id')
        .single();
      loginHistoryId = fallbackHistory.data?.id || null;
    }

    const rawToken = generateOpaqueToken();
    const tokenHash = await sha256Hex(rawToken);
    let issuedToken = rawToken;

    const { error: sessionErr } = await serviceClient.from('super_admin_sessions').insert({
      token_hash: tokenHash,
      login_history_id: loginHistoryId,
      expires_at: expiresAt,
    });

    if (sessionErr) {
      const kind = classifyDbError(sessionErr);
      if (kind === 'permission_denied') {
        console.error('Failed to persist super_admin session (42501):', sessionErr);
        return jsonResponse(
          {
            error:
              'Super Admin database permissions need to be initialized. Run migration 009_fix_super_admin_permissions.sql and redeploy Edge Functions.',
            code: 'ADMIN_DB_PERMISSION_DENIED',
          },
          500
        );
      }
      if (kind === 'invalid_service_key') {
        console.error('Failed to persist super_admin session (service key):', sessionErr);
        return jsonResponse(
          {
            error:
              'Edge Function server API key is invalid or legacy keys are disabled. Configure SB_SECRET_KEY in Supabase Edge Function secrets.',
            code: 'ADMIN_SERVICE_KEY_INVALID',
          },
          500
        );
      }
      if (kind !== 'schema_missing') {
        console.error('Failed to persist super_admin session:', sessionErr);
        return jsonResponse({ error: 'Could not create Super Admin session.' }, 500);
      }

      issuedToken = await signRoleToken({
        jti: crypto.randomUUID(),
        role: 'super_admin',
        loginHistoryId,
        exp: expiresAtDate.getTime(),
      });
    }

    await serviceClient.from('audit_events').insert({
      actor_user_id: null,
      actor_role: 'super_admin',
      actor_display_name: 'Super Admin (Owner)',
      actor_email: '',
      event_type: 'auth.login.success',
      related_record_id: loginHistoryId,
      event_description: 'Super Admin unlocked dashboard via server-verified password',
      metadata: { session_info: sessionInfo },
    });

    return jsonResponse({
      token: issuedToken,
      expiresAt,
      role: 'super_admin',
      displayName: 'Super Admin',
      loginHistoryId,
    });
  } catch (err) {
    console.error('super-admin-login error:', err);
    return jsonResponse({ error: 'Unable to process Super Admin sign-in.' }, 500);
  }
});
