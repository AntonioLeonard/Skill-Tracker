import { invokeEdgeFunction } from './roleAuthService.js';

/**
 * Translates administrative API / database errors into safe, clear UI messages
 * without exposing raw SQL or internal PostgreSQL details.
 */
export function formatAdminErrorMessage(
  error,
  action = 'load Super Admin dashboard data'
) {
  const code = String(error?.code || '').toUpperCase();
  const raw = String(error?.message || '').toLowerCase();

  if (
    code === 'ADMIN_SERVICE_KEY_INVALID' ||
    raw.includes('legacy api keys are disabled') ||
    raw.includes('sb_secret_key')
  ) {
    return 'Edge Function server API key is invalid or legacy keys are disabled. Configure SB_SECRET_KEY in Supabase Edge Function secrets and redeploy admin-actions.';
  }

  if (
    code === 'ADMIN_DB_SCHEMA_MISSING' ||
    raw.includes('tables or columns are missing') ||
    raw.includes('pgrst205') ||
    raw.includes('42p01')
  ) {
    return 'Super Admin database tables are missing. Run migrations 007–009 (or supabase/schema.sql) in Supabase SQL Editor and click Retry.';
  }

  if (
    code === 'ADMIN_DB_PERMISSION_DENIED' ||
    raw.includes('permission denied') ||
    raw.includes('42501') ||
    raw.includes('row-level security') ||
    raw.includes('admin_db_permission_denied') ||
    raw.includes('database permissions')
  ) {
    return 'Super Admin database permissions need to be initialized on the server. Run migration 009_fix_super_admin_permissions.sql in Supabase SQL Editor and redeploy the admin-actions Edge Function, then click Retry.';
  }

  if (
    raw.includes('unauthorized') ||
    raw.includes('expired') ||
    raw.includes('invalid session') ||
    raw.includes('super admin session')
  ) {
    return 'Your Super Admin session is invalid or has expired. Sign out and unlock again with the Super Admin password.';
  }

  if (
    raw.includes('failed to fetch') ||
    raw.includes('network') ||
    raw.includes('could not reach server') ||
    raw.includes('unable to reach the server')
  ) {
    return 'Unable to reach the server verification function. Check your connection and ensure Supabase Edge Functions are deployed.';
  }

  return `Unable to ${action}. Please try again.`;
}

function buildAdminAuthOptions({ adminToken = '', accessToken = '' } = {}) {
  if (adminToken) {
    return { adminToken };
  }
  if (accessToken) {
    return { accessToken };
  }
  return null;
}

/**
 * Retrieves Super Admin monitoring & audit data strictly through the server-verified
 * `admin-actions` Edge Function (never queries protected tables directly from the client).
 */
export async function fetchAdminSnapshot({
  adminToken = '',
  accessToken = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const authOpts = buildAdminAuthOptions({ adminToken, accessToken });
  if (!authOpts) {
    return {
      snapshot: null,
      error: new Error('Super Admin authentication is required.'),
    };
  }

  const edgeRes = await invokeEdgeFunction(
    'admin-actions',
    {
      method: 'POST',
      ...authOpts,
      body: { action: 'snapshot' },
    },
    fetchImpl
  );

  if (edgeRes.error || !edgeRes.data) {
    return {
      snapshot: null,
      error: new Error(
        formatAdminErrorMessage(
          edgeRes.error || new Error('Unauthorized Super Admin session.'),
          'load Super Admin dashboard data'
        )
      ),
    };
  }

  return { snapshot: edgeRes.data, error: null };
}

export async function setMonitoredLearner({
  targetLearnerId,
  adminToken = '',
  accessToken = '',
  fetchImpl = globalThis.fetch,
}) {
  const authOpts = buildAdminAuthOptions({ adminToken, accessToken });
  if (!authOpts) {
    return { error: new Error('Super Admin authentication is required.') };
  }

  const edgeRes = await invokeEdgeFunction(
    'admin-actions',
    {
      method: 'POST',
      ...authOpts,
      body: { action: 'set_monitored_learner', targetLearnerId },
    },
    fetchImpl
  );

  if (edgeRes.error) {
    return {
      error: new Error(
        formatAdminErrorMessage(edgeRes.error, 'update monitoring target')
      ),
    };
  }
  return { error: null };
}

export async function setUserAccountStatus({
  targetUserId,
  accountStatus,
  adminToken = '',
  accessToken = '',
  fetchImpl = globalThis.fetch,
}) {
  const authOpts = buildAdminAuthOptions({ adminToken, accessToken });
  if (!authOpts) {
    return { error: new Error('Super Admin authentication is required.') };
  }

  const edgeRes = await invokeEdgeFunction(
    'admin-actions',
    {
      method: 'POST',
      ...authOpts,
      body: { action: 'set_account_status', targetUserId, accountStatus },
    },
    fetchImpl
  );

  if (edgeRes.error) {
    return {
      error: new Error(
        formatAdminErrorMessage(edgeRes.error, 'update user account status')
      ),
    };
  }
  return { error: null };
}
