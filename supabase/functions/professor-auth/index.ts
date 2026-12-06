import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  checkRateLimit,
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
  verifyProfessorToken,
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
      const token = String(body?.token || req.headers.get('x-professor-token') || '');
      const { session, error } = await verifyProfessorToken(token, serviceClient);
      if (error || !session) {
        return jsonResponse({ valid: false, error: error || 'Invalid session.' }, 401);
      }
      return jsonResponse({
        valid: true,
        role: 'professor',
        displayName: session.display_name || session.entered_email || 'Professor',
        enteredEmail: session.entered_email || session.display_name || '',
        identityVerified: Boolean(session.identity_verified),
        expiresAt: session.expires_at,
        loginHistoryId: session.login_history_id,
      });
    }

    if (action === 'logout') {
      const token = String(body?.token || req.headers.get('x-professor-token') || '');
      const { session } = await verifyProfessorToken(token, serviceClient);
      if (session) {
        const nowIso = new Date().toISOString();
        if (session.id) {
          await serviceClient
            .from('professor_sessions')
            .update({ revoked_at: nowIso })
            .eq('id', session.id);
        }

        if (session.login_history_id) {
          const upd = await serviceClient
            .from('login_history')
            .update({ logout_at: nowIso, session_status: 'signed_out' })
            .eq('id', session.login_history_id);
          if (upd.error) {
            await serviceClient
              .from('login_history')
              .update({ logout_at: nowIso })
              .eq('id', session.login_history_id);
          }
        }

        const label = session.display_name || session.entered_email || 'Professor';
        await serviceClient.from('audit_events').insert({
          actor_user_id: null,
          actor_role: 'professor',
          actor_display_name: label,
          actor_email: label,
          event_type: 'auth.logout',
          related_record_id: session.login_history_id || session.id || null,
          event_description: `Professor monitoring session ended (${label}, unverified shared-code label)`,
        });
      }
      return jsonResponse({ success: true });
    }

    // Default action: shared-code login (accepts ANY arbitrary email/address label)
    const emailOrAddress = String(body?.emailOrAddress || body?.displayName || '').trim();
    const accessCode = String(body?.accessCode || '');

    if (emailOrAddress.length < 2 || emailOrAddress.length > 120) {
      return jsonResponse(
        { error: 'Please enter an email or address identifier (2–120 characters).' },
        400
      );
    }

    const expectedCode = getEnv('PROFESSOR_ACCESS_CODE');
    if (!expectedCode) {
      return jsonResponse(
        {
          error:
            'Professor access is not configured on the server (missing PROFESSOR_ACCESS_CODE secret).',
        },
        503
      );
    }

    const scopeKey = await getClientScopeKey(req, 'professor');
    const rateCheck = await checkRateLimit(serviceClient, scopeKey);
    if (rateCheck.blocked) {
      const mins = Math.max(1, Math.ceil(rateCheck.retryAfterSeconds / 60));
      return jsonResponse(
        {
          error: `Too many failed Professor access attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`,
        },
        429
      );
    }

    const sessionInfo = summarizeUserAgent(req);
    if (!accessCode || !timingSafeEqual(accessCode, expectedCode)) {
      await recordFailedAttempt(serviceClient, scopeKey);
      await serviceClient.from('audit_events').insert({
        actor_user_id: null,
        actor_role: 'professor',
        actor_display_name: emailOrAddress,
        actor_email: emailOrAddress,
        event_type: 'auth.login.failed',
        event_description: `Failed professor shared-code access attempt for "${emailOrAddress}"`,
        metadata: { identity_verified: false, session_info: sessionInfo },
      });
      return jsonResponse({ error: 'Invalid professor access code.' }, 401);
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
        display_name: emailOrAddress,
        email: emailOrAddress,
        role: 'professor',
        identity_verified: false,
        session_info: `Shared Access Code (Unverified Label) · ${sessionInfo}`,
        login_at: nowIso,
        expires_at: expiresAt,
        session_status: 'active',
      })
      .select('id')
      .single();

    if (!historyInsert.error && historyInsert.data?.id) {
      loginHistoryId = historyInsert.data.id;
    } else {
      const fallbackHistory = await serviceClient
        .from('login_history')
        .insert({
          user_id: null,
          display_name: emailOrAddress,
          email: emailOrAddress,
          role: 'professor',
          identity_verified: false,
          session_info: `Shared Access Code (Unverified Label) · ${sessionInfo}`,
          login_at: nowIso,
        })
        .select('id')
        .single();
      loginHistoryId = fallbackHistory.data?.id || null;
    }

    const rawToken = generateOpaqueToken();
    const tokenHash = await sha256Hex(rawToken);
    let issuedToken = rawToken;

    let sessionErr = null;
    const insertPrimary = await serviceClient.from('professor_sessions').insert({
      token_hash: tokenHash,
      display_name: emailOrAddress,
      entered_email: emailOrAddress,
      identity_verified: false,
      login_history_id: loginHistoryId,
      expires_at: expiresAt,
    });
    sessionErr = insertPrimary.error;

    if (sessionErr) {
      // Retry without entered_email in case migration 008 has not been run yet
      const insertCompat = await serviceClient.from('professor_sessions').insert({
        token_hash: tokenHash,
        display_name: emailOrAddress,
        identity_verified: false,
        login_history_id: loginHistoryId,
        expires_at: expiresAt,
      });
      sessionErr = insertCompat.error;
    }

    if (sessionErr) {
      // Retry with minimal core columns if professor_sessions came from an older schema
      const insertMinimal = await serviceClient.from('professor_sessions').insert({
        token_hash: tokenHash,
        display_name: emailOrAddress,
        expires_at: expiresAt,
      });
      sessionErr = insertMinimal.error;
    }

    if (sessionErr) {
      console.error('professor_sessions insert error (falling back to signed token):', sessionErr);
      issuedToken = await signRoleToken({
        jti: crypto.randomUUID(),
        role: 'professor',
        displayName: emailOrAddress,
        loginHistoryId,
        exp: expiresAtDate.getTime(),
      });
    }

    await serviceClient.from('audit_events').insert({
      actor_user_id: null,
      actor_role: 'professor',
      actor_display_name: emailOrAddress,
      actor_email: emailOrAddress,
      event_type: 'auth.login.success',
      related_record_id: loginHistoryId,
      event_description: `Professor monitoring access via shared code (unverified label: ${emailOrAddress})`,
      metadata: { identity_verified: false, session_info: sessionInfo },
    });

    return jsonResponse({
      token: issuedToken,
      expiresAt,
      displayName: emailOrAddress,
      enteredEmail: emailOrAddress,
      role: 'professor',
      identityVerified: false,
      loginHistoryId,
    });
  } catch (err) {
    console.error('professor-auth error:', err);
    return jsonResponse({ error: 'Unable to process professor authentication.' }, 500);
  }
});
