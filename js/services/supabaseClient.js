import { SUPABASE_CONFIG } from '../config/supabaseConfig.js';
import { logger } from '../utils/logger.js';
import { isPlaceholderValue, isValidHttpUrl } from '../utils/validators.js';

const SUPABASE_CDN_ESM_URL =
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const PLACEHOLDER_URLS = ['https://your-project-id.supabase.co'];
const PLACEHOLDER_KEYS = [
  'your-supabase-anon-key',
  'your-supabase-publishable-or-anon-key',
];

let supabaseClient = null;

function isServiceRoleJwt(token) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json =
      typeof atob === 'function'
        ? atob(base64)
        : Buffer.from(base64, 'base64').toString('utf8');
    const payload = JSON.parse(json);
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Validates Supabase client config and blocks local frontend URLs or secret keys.
 */
export function validateSupabaseConfig(
  config = SUPABASE_CONFIG,
  currentOrigin = typeof window !== 'undefined' ? window.location.origin : ''
) {
  const url = String(config?.url || '').trim();
  const anonKey = String(config?.anonKey || '').trim();

  const isUrlPlaceholder = isPlaceholderValue(url, PLACEHOLDER_URLS);
  const isKeyPlaceholder = isPlaceholderValue(anonKey, PLACEHOLDER_KEYS);

  if (isUrlPlaceholder || isKeyPlaceholder) {
    return {
      valid: false,
      status: 'unconfigured',
      message: 'Awaiting credentials in js/config/supabaseConfig.js',
    };
  }

  if (!isValidHttpUrl(url)) {
    return {
      valid: false,
      status: 'error',
      message:
        'Invalid Supabase URL. Use your Supabase Project URL (e.g. https://your-project-id.supabase.co).',
    };
  }

  try {
    const parsedUrl = new URL(url);
    if (currentOrigin && parsedUrl.origin === currentOrigin) {
      return {
        valid: false,
        status: 'error',
        message:
          'Invalid Supabase URL: use your Supabase Project URL (https://your-project-id.supabase.co), not your local frontend server URL.',
      };
    }
  } catch {
    return {
      valid: false,
      status: 'error',
      message: 'Invalid Supabase URL format.',
    };
  }

  if (anonKey.startsWith('sb_secret_') || isServiceRoleJwt(anonKey)) {
    return {
      valid: false,
      status: 'error',
      message:
        'Security error: do not use a secret (sb_secret_ / service_role) key in frontend code. Use your Supabase publishable or anon key.',
    };
  }

  return {
    valid: true,
    status: 'ready',
    message: '',
  };
}

/**
 * Checks whether valid non-placeholder Supabase credentials are present.
 */
export function isSupabaseConfigured() {
  return validateSupabaseConfig(SUPABASE_CONFIG).valid;
}

/**
 * Initializes and caches the Supabase singleton client.
 */
export async function initSupabase() {
  if (supabaseClient) {
    return {
      client: supabaseClient,
      status: 'ready',
      message: 'Connected and initialized',
    };
  }

  const check = validateSupabaseConfig(SUPABASE_CONFIG);
  if (!check.valid) {
    if (check.status === 'error') {
      logger.error(check.message);
    } else {
      logger.warn(
        'Supabase credentials are not configured yet. Update js/config/supabaseConfig.js to enable backend features.'
      );
    }
    return {
      client: null,
      status: check.status,
      message: check.message,
    };
  }

  try {
    const { createClient } = await import(SUPABASE_CDN_ESM_URL);
    supabaseClient = createClient(
      SUPABASE_CONFIG.url.trim(),
      SUPABASE_CONFIG.anonKey.trim(),
      SUPABASE_CONFIG.options
    );

    logger.info('Supabase client initialized.');
    return {
      client: supabaseClient,
      status: 'ready',
      message: 'Client initialized (PostgreSQL, Auth & Realtime ready)',
    };
  } catch (error) {
    logger.error('Failed to initialize Supabase client:', error);
    return {
      client: null,
      status: 'error',
      message: 'Failed to load Supabase SDK',
    };
  }
}

/**
 * Returns the initialized Supabase client instance, or null if not ready.
 */
export function getSupabaseClient() {
  return supabaseClient;
}
