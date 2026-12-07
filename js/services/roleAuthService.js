import { SUPABASE_CONFIG } from '../config/supabaseConfig.js';
import { logger } from '../utils/logger.js';
import { ROLES } from '../modules/authGuard.js';

const PROF_TOKEN_STORAGE_KEY = 'skillTracker.professorSessionToken';
const ADMIN_TOKEN_STORAGE_KEY = 'skillTracker.superAdminSessionToken';
const LOGIN_HISTORY_ID_KEY = 'skillTracker.loginHistoryId';

function getFunctionsBaseUrl() {
  const url = String(SUPABASE_CONFIG?.url || '').trim().replace(/\/+$/, '');
  return url ? `${url}/functions/v1` : '';
}

function getAnonKey() {
  return String(SUPABASE_CONFIG?.anonKey || '').trim();
}

function readSessionStorage(key) {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) || '' : '';
  } catch {
    return '';
  }
}

function writeSessionStorage(key, value) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (value) {
      sessionStorage.setItem(key, value);
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restriction
  }
}

export function getStoredProfessorToken() {
  return readSessionStorage(PROF_TOKEN_STORAGE_KEY);
}

export function setStoredProfessorToken(token) {
  writeSessionStorage(PROF_TOKEN_STORAGE_KEY, token);
}

export function getStoredSuperAdminToken() {
  return readSessionStorage(ADMIN_TOKEN_STORAGE_KEY);
}

export function setStoredSuperAdminToken(token) {
  writeSessionStorage(ADMIN_TOKEN_STORAGE_KEY, token);
}

export function getStoredLoginHistoryId() {
  return readSessionStorage(LOGIN_HISTORY_ID_KEY);
}

export function setStoredLoginHistoryId(id) {
  writeSessionStorage(LOGIN_HISTORY_ID_KEY, id);
}

export function resolveAuthenticatedRole(profile) {
  const role = profile?.role;
  if (
    role === ROLES.SUPER_ADMIN ||
    role === ROLES.PROFESSOR ||
    role === ROLES.LEARNER
  ) {
    return role;
  }
  return ROLES.LEARNER;
}

/**
 * Calls a Supabase Edge Function with proper apikey, CORS, and session token headers.
 * Never sends a non-JWT sb_publishable_ key inside an Authorization Bearer header.
 */
export async function invokeEdgeFunction(
  functionName,
  {
    method = 'POST',
    body = undefined,
    accessToken = '',
    professorToken = '',
    adminToken = '',
  } = {},
  fetchImpl = globalThis.fetch
) {
  const baseUrl = getFunctionsBaseUrl();
  const anonKey = getAnonKey();
  if (!baseUrl || !anonKey || typeof fetchImpl !== 'function') {
    return {
      data: null,
      error: new Error('Supabase Edge Functions are not configured.'),
      status: 0,
    };
  }

  const headers = {
    apikey: anonKey,
    'Content-Type': 'application/json',
  };

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (anonKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${anonKey}`;
  }

  if (professorToken) {
    headers['x-professor-token'] = professorToken;
  }
  if (adminToken) {
    headers['x-admin-token'] = adminToken;
  }

  try {
    const response = await fetchImpl(`${baseUrl}/${functionName}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const err = new Error(data?.error || `Request failed (${response.status}).`);
      err.status = response.status;
      if (data?.code) {
        err.code = data.code;
      }
      return {
        data: null,
        error: err,
        status: response.status,
      };
    }

    return { data, error: null, status: response.status };
  } catch (error) {
    logger.warn(`Edge function ${functionName} request failed:`, error);
    return {
      data: null,
      error: new Error(
        'Could not reach server verification function. Ensure Supabase Edge Functions are deployed.'
      ),
      status: 0,
    };
  }
}

/**
 * Authenticates the Super Admin using ONLY the password verified server-side
 * against the `SUPER_ADMIN_PASSWORD` Edge Function secret.
 */
export async function loginSuperAdmin(
  password,
  fetchImpl = globalThis.fetch
) {
  const { data, error } = await invokeEdgeFunction(
    'super-admin-login',
    {
      method: 'POST',
      body: { action: 'login', password: String(password || '') },
    },
    fetchImpl
  );

  if (error || !data?.token) {
    return {
      adminSession: null,
      error: error || new Error('Incorrect Super Admin password.'),
    };
  }

  setStoredSuperAdminToken(data.token);
  if (data.loginHistoryId) {
    setStoredLoginHistoryId(data.loginHistoryId);
  }

  return {
    adminSession: {
      token: data.token,
      role: ROLES.SUPER_ADMIN,
      displayName: data.displayName || 'Super Admin',
      expiresAt: data.expiresAt,
      loginHistoryId: data.loginHistoryId || null,
    },
    error: null,
  };
}

/**
 * Verifies a stored Super Admin token with the server on page reload.
 * Never trusts client storage without server verification.
 */
export async function verifySuperAdminSession(fetchImpl = globalThis.fetch) {
  const token = getStoredSuperAdminToken();
  if (!token) return null;

  const { data, error } = await invokeEdgeFunction(
    'super-admin-login',
    {
      method: 'POST',
      body: { action: 'verify', token },
      adminToken: token,
    },
    fetchImpl
  );

  if (error || !data?.valid) {
    setStoredSuperAdminToken('');
    return null;
  }

  return {
    token,
    role: ROLES.SUPER_ADMIN,
    displayName: data.displayName || 'Super Admin',
    expiresAt: data.expiresAt,
    loginHistoryId: data.loginHistoryId || null,
  };
}

/**
 * Revokes a Super Admin session cleanly on the server.
 */
export async function logoutSuperAdminSession(fetchImpl = globalThis.fetch) {
  const token = getStoredSuperAdminToken();
  if (token) {
    await invokeEdgeFunction(
      'super-admin-login',
      {
        method: 'POST',
        body: { action: 'logout', token },
        adminToken: token,
      },
      fetchImpl
    );
  }
  setStoredSuperAdminToken('');
  setStoredLoginHistoryId('');
}

/**
 * Authenticates a Professor using the server-side `PROFESSOR_ACCESS_CODE` secret.
 * Accepts any email/address label without requiring Supabase registration.
 */
export async function loginProfessorWithCode(
  { emailOrAddress = '', displayName = '', accessCode = '' },
  fetchImpl = globalThis.fetch
) {
  const enteredLabel = String(emailOrAddress || displayName || '').trim();
  const { data, error } = await invokeEdgeFunction(
    'professor-auth',
    {
      method: 'POST',
      body: {
        action: 'login',
        emailOrAddress: enteredLabel,
        displayName: enteredLabel,
        accessCode: String(accessCode || ''),
      },
    },
    fetchImpl
  );

  if (error || !data?.token) {
    return {
      professorSession: null,
      error: error || new Error('Invalid professor access code.'),
    };
  }

  setStoredProfessorToken(data.token);
  if (data.loginHistoryId) {
    setStoredLoginHistoryId(data.loginHistoryId);
  }

  return {
    professorSession: {
      token: data.token,
      role: ROLES.PROFESSOR,
      displayName: data.displayName || enteredLabel,
      enteredEmail: data.enteredEmail || data.displayName || enteredLabel,
      identityVerified: Boolean(data.identityVerified),
      expiresAt: data.expiresAt,
      loginHistoryId: data.loginHistoryId || null,
    },
    error: null,
  };
}

/**
 * Verifies a stored professor token with the server on page reload.
 * Never trusts client storage without server verification.
 */
export async function verifyProfessorSession(fetchImpl = globalThis.fetch) {
  const token = getStoredProfessorToken();
  if (!token) return null;

  const { data, error } = await invokeEdgeFunction(
    'professor-auth',
    {
      method: 'POST',
      body: { action: 'verify', token },
      professorToken: token,
    },
    fetchImpl
  );

  if (error || !data?.valid) {
    setStoredProfessorToken('');
    return null;
  }

  return {
    token,
    role: ROLES.PROFESSOR,
    displayName: data.displayName,
    enteredEmail: data.enteredEmail || data.displayName,
    identityVerified: Boolean(data.identityVerified),
    expiresAt: data.expiresAt,
    loginHistoryId: data.loginHistoryId || null,
  };
}

/**
 * Revokes a shared-code professor session cleanly on the server.
 */
export async function logoutProfessorSession(fetchImpl = globalThis.fetch) {
  const token = getStoredProfessorToken();
  if (token) {
    await invokeEdgeFunction(
      'professor-auth',
      {
        method: 'POST',
        body: { action: 'logout', token },
        professorToken: token,
      },
      fetchImpl
    );
  }
  setStoredProfessorToken('');
  setStoredLoginHistoryId('');
}

/**
 * Logs authentication audit events (login success, logout, failed login) server-side.
 */
export async function recordAuthAuditEvent(
  { eventType, accessToken = '', email = '', loginHistoryId = '' },
  fetchImpl = globalThis.fetch
) {
  const resolvedHistoryId = loginHistoryId || getStoredLoginHistoryId();
  const { data } = await invokeEdgeFunction(
    'audit-log',
    {
      method: 'POST',
      accessToken,
      body: {
        eventType,
        email,
        loginHistoryId: resolvedHistoryId || null,
      },
    },
    fetchImpl
  );

  if (eventType === 'auth.login.success' && data?.loginHistoryId) {
    setStoredLoginHistoryId(data.loginHistoryId);
  } else if (eventType === 'auth.logout') {
    setStoredLoginHistoryId('');
  }

  return data;
}
