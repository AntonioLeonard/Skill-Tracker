import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const AUTH_ERROR_MAP = {
  invalid_credentials: 'Invalid email or password. Please try again.',
  email_not_confirmed:
    'Please confirm your email address before signing in.',
  user_already_exists:
    'An account with this email already exists. Try signing in instead.',
  weak_password:
    'Password is too weak. Please choose at least 8 characters.',
  over_email_send_rate_limit:
    'Too many email requests. Please wait a few minutes before trying again.',
};

/**
 * Converts Supabase Auth errors into clear user-facing messages.
 */
export function formatAuthError(error) {
  if (!error) return 'An unexpected authentication error occurred.';

  const code = error.code || '';
  if (code && AUTH_ERROR_MAP[code]) {
    return AUTH_ERROR_MAP[code];
  }

  const msg = String(error.message || '').toLowerCase();
  if (msg.includes('invalid login credentials')) {
    return AUTH_ERROR_MAP.invalid_credentials;
  }
  if (msg.includes('email not confirmed')) {
    return AUTH_ERROR_MAP.email_not_confirmed;
  }
  if (msg.includes('already registered')) {
    return AUTH_ERROR_MAP.user_already_exists;
  }

  return error.message || 'Authentication request failed. Please try again.';
}

/**
 * Uses the currently loaded app URL for email confirmation.
 * This is important for path-based hosting such as GitHub Pages
 * (https://owner.github.io/repository/), where Supabase must not fall
 * back to a stale localhost Site URL.
 */
export function getEmailConfirmationRedirectUrl() {
  const productionUrl = 'https://antonioleonard.github.io/Skill-Tracker/';

  if (typeof window === 'undefined' || !window.location?.origin) {
    return productionUrl;
  }

  const currentOrigin = window.location.origin;
  const isLocalDevelopment =
    currentOrigin === 'http://localhost' ||
    currentOrigin.startsWith('http://localhost:') ||
    currentOrigin === 'http://127.0.0.1' ||
    currentOrigin.startsWith('http://127.0.0.1:');

  // A confirmation email may be opened on a different device. Never send
  // a mobile user back to the developer's localhost server.
  if (isLocalDevelopment) return productionUrl;

  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

function requireClient(clientOverride) {
  const client = clientOverride || getSupabaseClient();
  if (!client) {
    return {
      client: null,
      error: new Error(
        'Supabase is not configured. Add your project URL and anon key in js/config/supabaseConfig.js.'
      ),
    };
  }
  return { client, error: null };
}

/**
 * Registers a new user with full name, email, and password.
 */
export async function registerWithEmail(
  { fullName, email, password },
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { user: null, session: null, error: clientError };
  }

  try {
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
        },
        // Explicitly return to this deployment after email confirmation.
        // Supabase will reject it unless the exact URL is in Auth > URL Configuration.
        ...(getEmailConfirmationRedirectUrl()
          ? { emailRedirectTo: getEmailConfirmationRedirectUrl() }
          : {}),
      },
    });

    if (error) {
      return { user: null, session: null, error: new Error(formatAuthError(error)) };
    }

    return {
      user: data?.user ?? null,
      session: data?.session ?? null,
      error: null,
    };
  } catch (error) {
    logger.error('Registration error:', error);
    return { user: null, session: null, error: new Error(formatAuthError(error)) };
  }
}

/**
 * Signs in an existing user using email and password.
 */
export async function loginWithEmail({ email, password }, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { user: null, session: null, error: clientError };
  }

  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      return { user: null, session: null, error: new Error(formatAuthError(error)) };
    }

    return {
      user: data?.user ?? null,
      session: data?.session ?? null,
      error: null,
    };
  } catch (error) {
    logger.error('Login error:', error);
    return { user: null, session: null, error: new Error(formatAuthError(error)) };
  }
}

/**
 * Signs out the currently authenticated user.
 */
export async function logout(clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { error: clientError };
  }

  try {
    const { error } = await client.auth.signOut();
    if (error) {
      return { error: new Error(formatAuthError(error)) };
    }
    return { error: null };
  } catch (error) {
    logger.error('Logout error:', error);
    return { error: new Error(formatAuthError(error)) };
  }
}

/**
 * Sends a password reset email via Supabase Auth.
 */
export async function sendPasswordReset(
  email,
  redirectTo = undefined,
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { error: clientError };
  }

  try {
    const options = redirectTo ? { redirectTo } : undefined;
    const { error } = await client.auth.resetPasswordForEmail(
      email.trim(),
      options
    );
    if (error) {
      return { error: new Error(formatAuthError(error)) };
    }
    return { error: null };
  } catch (error) {
    logger.error('Password reset error:', error);
    return { error: new Error(formatAuthError(error)) };
  }
}

/**
 * Updates the current authenticated user's password (used during recovery).
 */
export async function updatePassword(newPassword, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) {
    return { user: null, error: clientError };
  }

  try {
    const { data, error } = await client.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      return { user: null, error: new Error(formatAuthError(error)) };
    }
    return { user: data?.user ?? null, error: null };
  } catch (error) {
    logger.error('Update password error:', error);
    return { user: null, error: new Error(formatAuthError(error)) };
  }
}

/**
 * Retrieves the current Supabase auth session if the client is initialized.
 */
export async function getCurrentSession(clientOverride = null) {
  const client = clientOverride || getSupabaseClient();
  if (!client) {
    return { session: null, error: null };
  }

  try {
    const { data, error } = await client.auth.getSession();
    if (error) {
      logger.warn('Error fetching auth session:', error.message);
      return { session: null, error };
    }
    return { session: data?.session ?? null, error: null };
  } catch (error) {
    logger.error('Unexpected error fetching auth session:', error);
    return { session: null, error };
  }
}

/**
 * Subscribes to Supabase auth state changes.
 * Returns an unsubscribe function.
 */
export function onAuthStateChange(callback, clientOverride = null) {
  const client = clientOverride || getSupabaseClient();
  if (!client || typeof callback !== 'function') {
    return () => {};
  }

  const { data } = client.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });

  return () => {
    data?.subscription?.unsubscribe();
  };
}
