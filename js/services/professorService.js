import { invokeEdgeFunction } from './roleAuthService.js';

function formatProfessorMonitoringError(error, status = 0) {
  const code = String(error?.code || '').toUpperCase();
  const rawMessage = String(error?.message || '').trim();
  const lower = rawMessage.toLowerCase();

  let message = rawMessage || 'Unable to load professor monitoring snapshot.';

  if (status === 401) {
    if (lower.includes('expired') && lower.includes('invalid')) {
      message = rawMessage;
    } else if (lower.includes('expired')) {
      message = 'Professor session is invalid or has expired. Please sign in again.';
    } else if (lower.includes('signed out') || lower.includes('revoked')) {
      message =
        'Professor session is invalid or expired because it has been signed out. Please sign in again.';
    } else if (
      !rawMessage ||
      lower === 'unauthorized' ||
      lower === 'unauthorized professor monitoring session.' ||
      /^request failed \(401\)\.?$/.test(lower)
    ) {
      message = 'Professor session is invalid or expired. Please sign in again.';
    } else {
      message = `Professor session is invalid or expired: ${rawMessage}`;
    }
  } else if (status === 403) {
    if (lower.includes('not authorized')) {
      message = rawMessage;
    } else if (
      !rawMessage ||
      lower === 'forbidden' ||
      /^request failed \(403\)\.?$/.test(lower)
    ) {
      message = 'Professor is not authorized to access monitoring data.';
    } else {
      message = `Professor is not authorized: ${rawMessage}`;
    }
  } else if (status >= 500) {
    if (
      code === 'PROFESSOR_SERVICE_KEY_INVALID' ||
      lower.includes('legacy api keys are disabled') ||
      lower.includes('sb_secret_key')
    ) {
      message =
        'Edge Function server API key is invalid or legacy keys are disabled. Configure SB_SECRET_KEY in Supabase Edge Function secrets and redeploy professor-monitor.';
    } else if (
      code === 'PROFESSOR_DB_SCHEMA_MISSING' ||
      lower.includes('tables or columns are missing')
    ) {
      message =
        'Professor monitoring database tables are missing. Run migrations 007–009 (or supabase/schema.sql) in Supabase SQL Editor.';
    } else if (
      code === 'PROFESSOR_DB_PERMISSION_DENIED' ||
      lower.includes('permission denied') ||
      lower.includes('42501') ||
      lower.includes('missing server database permissions')
    ) {
      message =
        'Server database permission error while loading professor monitoring data. Ensure migration 009_fix_super_admin_permissions.sql has been applied and professor-monitor Edge Function is deployed.';
    } else if (rawMessage && !/^request failed \(\d+\)\.?$/.test(lower)) {
      message = `Server/database error: ${rawMessage}`;
    } else {
      message =
        'A server/database error occurred while loading professor monitoring data. Please try again.';
    }
  }

  const formatted = new Error(message);
  if (status) {
    formatted.status = status;
  }
  if (code) {
    formatted.code = code;
  }
  return formatted;
}

/**
 * Strictly read-only Professor Monitoring service.
 * Exposes NO write/create/update/delete operations and retrieves data
 * exclusively through the authenticated `professor-monitor` Edge Function.
 */
export async function fetchProfessorMonitoringSnapshot(
  { professorToken = '', accessToken = '', learnerId = '', fetchImpl = globalThis.fetch } = {}
) {
  const cleanProfessorToken = String(professorToken || '').trim();
  const cleanAccessToken = String(accessToken || '').trim();

  if (!cleanProfessorToken && !cleanAccessToken) {
    const err = new Error(
      'Professor session is invalid or missing. Please sign in again.'
    );
    err.status = 401;
    return {
      snapshot: null,
      error: err,
    };
  }

  const authOptions = cleanProfessorToken
    ? { professorToken: cleanProfessorToken }
    : { accessToken: cleanAccessToken };

  const edgeRes = await invokeEdgeFunction(
    'professor-monitor',
    {
      method: 'POST',
      ...authOptions,
      body: { action: 'snapshot', ...(learnerId ? { learnerId } : {}) },
    },
    fetchImpl
  );

  if (edgeRes.error || !edgeRes.data) {
    return {
      snapshot: null,
      error: formatProfessorMonitoringError(
        edgeRes.error || new Error('Unable to load professor monitoring snapshot.'),
        edgeRes.status
      ),
    };
  }

  return { snapshot: edgeRes.data, error: null };
}
