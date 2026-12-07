import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

export function getEnv(name: string): string {
  return (Deno.env.get(name) || '').trim();
}

function isPublishableOrAnonKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('sb_publishable_')) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '==='.slice((base64.length + 3) % 4);
    const payload = JSON.parse(atob(padded));
    return payload?.role === 'anon' || payload?.role === 'authenticated';
  } catch {
    return false;
  }
}

export function classifyDbError(
  err: { code?: string; message?: string } | null | undefined
): 'permission_denied' | 'schema_missing' | 'invalid_service_key' | 'query_error' {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();

  if (
    msg.includes('legacy api keys are disabled') ||
    msg.includes('invalid api key') ||
    msg.includes('invalid jwt') ||
    code === 'PGRST301'
  ) {
    return 'invalid_service_key';
  }

  if (
    code === '42501' ||
    msg.includes('permission denied') ||
    msg.includes('row-level security')
  ) {
    return 'permission_denied';
  }

  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  ) {
    return 'schema_missing';
  }

  return 'query_error';
}

export function getServiceKeyCandidates(): string[] {
  const keys: string[] = [];
  const singleEnvNames = [
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SECRET_KEY',
    'SB_SECRET_KEY',
    'SERVICE_ROLE_KEY',
  ];

  for (const name of singleEnvNames) {
    const val = getEnv(name);
    if (val && !isPublishableOrAnonKey(val) && !keys.includes(val)) keys.push(val);
  }

  const secretKeysRaw = getEnv('SUPABASE_SECRET_KEYS');
  if (secretKeysRaw) {
    let parsed: string[] = [];
    if (secretKeysRaw.startsWith('[')) {
      try {
        const arr = JSON.parse(secretKeysRaw);
        if (Array.isArray(arr)) parsed = arr.map((x) => String(x).trim()).filter(Boolean);
      } catch {
        parsed = [];
      }
    } else {
      parsed = secretKeysRaw.split(',').map((s) => s.trim()).filter(Boolean);
    }
    for (const k of parsed) {
      if (!isPublishableOrAnonKey(k) && !keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}

export function getServiceClient(keyOverride?: string) {
  const url = getEnv('SUPABASE_URL');
  const serviceKey = keyOverride || getServiceKeyCandidates()[0] || '';
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or server service key.');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Resolves a working server-side Supabase service client, probing alternate
 * configured secret keys if the primary key is rejected (e.g. legacy key disabled).
 */
export async function resolveWorkingServiceClient() {
  const candidates = getServiceKeyCandidates();
  if (candidates.length === 0) {
    throw new Error('Missing SUPABASE_URL or server service key.');
  }

  const primary = getServiceClient(candidates[0]);
  if (candidates.length === 1) {
    return primary;
  }

  try {
    const probe = await primary.from('profiles').select('id').limit(1);
    if (!probe.error) {
      return primary;
    }
  } catch {
    // Try alternate keys if primary throws
  }

  for (const altKey of candidates.slice(1)) {
    try {
      const altClient = getServiceClient(altKey);
      const altProbe = await altClient.from('profiles').select('id').limit(1);
      if (!altProbe.error) {
        return altClient;
      }
    } catch {
      // Continue trying remaining candidates
    }
  }

  return primary;
}

export function getAnonClient() {
  const url = getEnv('SUPABASE_URL');
  const anonKey = getEnv('SUPABASE_ANON_KEY');
  if (!url || !anonKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_ANON_KEY.');
  }
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i += 1) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateOpaqueToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i += 1) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string) {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function getSigningSecret(): Promise<string> {
  const explicit = getEnv('SESSION_SIGNING_SECRET');
  if (explicit) return explicit;
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY') || getServiceKeyCandidates()[0] || '';
  const adminPwd = getEnv('SUPER_ADMIN_PASSWORD');
  const profCode = getEnv('PROFESSOR_ACCESS_CODE');
  return await sha256Hex(`${serviceKey}:${adminPwd}:${profCode}:skill-tracker-v2`);
}

export async function signRoleToken(payload: Record<string, unknown>): Promise<string> {
  const secret = await getSigningSecret();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const sig = base64UrlEncode(new Uint8Array(sigBuf));
  return `${body}.${sig}`;
}

export async function verifySignedRoleToken(token: string): Promise<Record<string, unknown> | null> {
  const clean = (token || '').trim();
  const parts = clean.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const sigBytes = base64UrlDecode(sig);
  const bodyBytes = base64UrlDecode(body);
  if (!sigBytes || !bodyBytes) return null;

  const secret = await getSigningSecret();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    new TextEncoder().encode(body)
  );
  if (!valid) return null;

  try {
    const payload = JSON.parse(new TextDecoder().decode(bodyBytes));
    if (!payload?.exp || Number(payload.exp) <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function verifyAuthenticatedUser(
  req: Request,
  serviceClient: ReturnType<typeof getServiceClient>
) {
  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt || jwt.startsWith('sb_publishable_')) {
    return { user: null, profile: null, error: 'Missing Authorization token.', dbError: null };
  }

  const { data: userData, error: userErr } = await serviceClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return { user: null, profile: null, error: 'Invalid or expired session.', dbError: null };
  }

  const { data: profile, error: profErr } = await serviceClient
    .from('profiles')
    .select(
      'id, full_name, email, role, account_status, learning_focus, weekly_goal_hours, created_at, updated_at, last_login_at'
    )
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profErr) {
    return {
      user: userData.user,
      profile: null,
      error: 'Unable to verify user profile in database.',
      dbError: profErr,
    };
  }

  if (!profile) {
    return { user: userData.user, profile: null, error: 'User profile not found.', dbError: null };
  }

  if (profile.account_status !== 'active') {
    return { user: userData.user, profile, error: 'Account is suspended.', dbError: null };
  }

  return { user: userData.user, profile, error: null, dbError: null };
}

export async function verifyProfessorToken(
  token: string,
  serviceClient: ReturnType<typeof getServiceClient>
) {
  const clean = (token || '').trim();
  if (!clean) {
    return { session: null, error: 'Missing professor session token.', dbError: null };
  }

  const tokenHash = await sha256Hex(clean);
  const { data, error } = await serviceClient
    .from('professor_sessions')
    .select('id, display_name, entered_email, identity_verified, login_history_id, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!error && data) {
    if (data.revoked_at) {
      return { session: null, error: 'Professor session has been signed out.', dbError: null };
    }
    if (new Date(data.expires_at).getTime() <= Date.now()) {
      return { session: null, error: 'Professor session has expired. Please sign in again.', dbError: null };
    }
    return { session: data, error: null, dbError: null };
  }

  let latestErr = error;
  if (error && classifyDbError(error) === 'schema_missing') {
    // Fallback for older professor_sessions schema missing entered_email
    const fallbackRes = await serviceClient
      .from('professor_sessions')
      .select('id, display_name, identity_verified, login_history_id, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!fallbackRes.error && fallbackRes.data) {
      const row = fallbackRes.data;
      if (row.revoked_at) {
        return { session: null, error: 'Professor session has been signed out.', dbError: null };
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        return { session: null, error: 'Professor session has expired. Please sign in again.', dbError: null };
      }
      return { session: { ...row, entered_email: row.display_name }, error: null, dbError: null };
    }
    latestErr = fallbackRes.error || error;
  }

  // Signed stateless fallback only if DB table was unavailable during initial setup
  const signed = await verifySignedRoleToken(clean);
  if (signed && signed.role === 'professor') {
    return {
      session: {
        id: String(signed.jti || ''),
        display_name: String(signed.displayName || ''),
        entered_email: String(signed.displayName || ''),
        identity_verified: false,
        login_history_id: signed.loginHistoryId ? String(signed.loginHistoryId) : null,
        expires_at: new Date(Number(signed.exp)).toISOString(),
        revoked_at: null,
      },
      error: null,
      dbError: null,
    };
  }

  if (latestErr) {
    const kind = classifyDbError(latestErr);
    if (kind === 'permission_denied' || kind === 'invalid_service_key') {
      return {
        session: null,
        error: 'Unable to verify professor session due to server database permissions.',
        dbError: latestErr,
      };
    }
  }

  return { session: null, error: 'Professor session not found or expired.', dbError: null };
}

export async function verifySuperAdminToken(
  token: string,
  serviceClient: ReturnType<typeof getServiceClient>
) {
  const clean = (token || '').trim();
  if (!clean) {
    return { session: null, error: 'Missing Super Admin session token.', dbError: null };
  }

  const tokenHash = await sha256Hex(clean);
  const { data, error } = await serviceClient
    .from('super_admin_sessions')
    .select('id, login_history_id, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!error && data) {
    if (data.revoked_at) {
      return { session: null, error: 'Super Admin session has been signed out.', dbError: null };
    }
    if (new Date(data.expires_at).getTime() <= Date.now()) {
      return { session: null, error: 'Super Admin session has expired. Please unlock again.', dbError: null };
    }
    return { session: data, error: null, dbError: null };
  }

  // Check if token is a valid signed super_admin token (only if super_admin_sessions table not yet migrated)
  if (error && classifyDbError(error) === 'schema_missing') {
    const signed = await verifySignedRoleToken(clean);
    if (signed && signed.role === 'super_admin') {
      return {
        session: {
          id: String(signed.jti || ''),
          login_history_id: signed.loginHistoryId ? String(signed.loginHistoryId) : null,
          expires_at: new Date(Number(signed.exp)).toISOString(),
          revoked_at: null,
        },
        error: null,
        dbError: null,
      };
    }
  }

  if (error) {
    const kind = classifyDbError(error);
    if (kind === 'permission_denied' || kind === 'invalid_service_key') {
      return {
        session: null,
        error: 'Unable to verify Super Admin session due to server database permissions.',
        dbError: error,
      };
    }
  }

  return { session: null, error: 'Invalid or expired Super Admin session.', dbError: null };
}

export async function verifySuperAdminRequest(
  req: Request,
  serviceClient: ReturnType<typeof getServiceClient>
) {
  const adminToken = (req.headers.get('x-admin-token') || '').trim();
  if (adminToken) {
    const { session, error, dbError } = await verifySuperAdminToken(adminToken, serviceClient);
    if (error || !session) {
      return {
        authorized: false,
        mode: 'token',
        user: null,
        profile: null,
        error: error || 'Unauthorized.',
        dbError: dbError || null,
      };
    }
    return {
      authorized: true,
      mode: 'token',
      user: null,
      profile: {
        id: null,
        full_name: 'Super Admin',
        email: '',
        role: 'super_admin',
        account_status: 'active',
      },
      session,
      error: null,
      dbError: null,
    };
  }

  const { user, profile, error, dbError } = await verifyAuthenticatedUser(req, serviceClient);
  if (error || !user || !profile) {
    return {
      authorized: false,
      mode: 'jwt',
      user: null,
      profile: null,
      error: error || 'Unauthorized.',
      dbError: dbError || null,
    };
  }
  if (profile.role !== 'super_admin') {
    return {
      authorized: false,
      mode: 'jwt',
      user,
      profile,
      error: 'Forbidden: Super Admin privileges are required.',
      dbError: null,
    };
  }
  return { authorized: true, mode: 'jwt', user, profile, error: null, dbError: null };
}

export function summarizeUserAgent(req: Request): string {
  return (req.headers.get('user-agent') || 'Browser session').slice(0, 140);
}

export async function getClientScopeKey(req: Request, prefix: string): Promise<string> {
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const cfIp = req.headers.get('cf-connecting-ip') || '';
  const ip = (cfIp || forwarded.split(',')[0] || 'unknown').trim();
  const ua = (req.headers.get('user-agent') || '').slice(0, 64);
  const hash = await sha256Hex(`${prefix}:${ip}:${ua}`);
  return `${prefix}:${hash.slice(0, 24)}`;
}

// In-memory rate limit fallback per isolate
const memoryRateLimits = new Map<
  string,
  { failedAttempts: number; windowStartedAt: number; blockedUntil: number | null }
>();

const MAX_FAILED_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;

export async function checkRateLimit(
  serviceClient: ReturnType<typeof getServiceClient>,
  scopeKey: string
): Promise<{ blocked: boolean; retryAfterSeconds: number }> {
  const now = Date.now();
  try {
    const { data, error } = await serviceClient
      .from('auth_rate_limits')
      .select('failed_attempts, window_started_at, blocked_until')
      .eq('scope_key', scopeKey)
      .maybeSingle();

    if (!error && data) {
      if (data.blocked_until) {
        const until = new Date(data.blocked_until).getTime();
        if (until > now) {
          return { blocked: true, retryAfterSeconds: Math.ceil((until - now) / 1000) };
        }
      }
      return { blocked: false, retryAfterSeconds: 0 };
    }
  } catch {
    // Fall back to isolate map
  }

  const mem = memoryRateLimits.get(scopeKey);
  if (mem?.blockedUntil && mem.blockedUntil > now) {
    return { blocked: true, retryAfterSeconds: Math.ceil((mem.blockedUntil - now) / 1000) };
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

export async function recordFailedAttempt(
  serviceClient: ReturnType<typeof getServiceClient>,
  scopeKey: string
) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const mem = memoryRateLimits.get(scopeKey);
  const memWindowValid = mem && now - mem.windowStartedAt < WINDOW_MS;
  const nextMemAttempts = memWindowValid ? mem.failedAttempts + 1 : 1;
  const memBlockedUntil = nextMemAttempts >= MAX_FAILED_ATTEMPTS ? now + BLOCK_MS : null;
  memoryRateLimits.set(scopeKey, {
    failedAttempts: nextMemAttempts,
    windowStartedAt: memWindowValid ? mem.windowStartedAt : now,
    blockedUntil: memBlockedUntil,
  });

  try {
    const { data, error } = await serviceClient
      .from('auth_rate_limits')
      .select('failed_attempts, window_started_at')
      .eq('scope_key', scopeKey)
      .maybeSingle();

    if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      return;
    }

    const windowStartedMs = data?.window_started_at
      ? new Date(data.window_started_at).getTime()
      : now;
    const withinWindow = data && now - windowStartedMs < WINDOW_MS;
    const nextAttempts = withinWindow ? Number(data.failed_attempts || 0) + 1 : 1;
    const blockedUntil =
      nextAttempts >= MAX_FAILED_ATTEMPTS ? new Date(now + BLOCK_MS).toISOString() : null;

    await serviceClient.from('auth_rate_limits').upsert({
      scope_key: scopeKey,
      failed_attempts: nextAttempts,
      window_started_at: withinWindow ? data.window_started_at : nowIso,
      blocked_until: blockedUntil,
      updated_at: nowIso,
    });
  } catch {
    // Ignore rate limit persistence errors
  }
}

export async function clearRateLimit(
  serviceClient: ReturnType<typeof getServiceClient>,
  scopeKey: string
) {
  memoryRateLimits.delete(scopeKey);
  try {
    await serviceClient.from('auth_rate_limits').delete().eq('scope_key', scopeKey);
  } catch {
    // Ignore
  }
}
