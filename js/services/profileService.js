import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const TABLE_NAME = 'profiles';
const BASE_PROFILE_COLUMNS =
  'id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at';
const PROFILE_COLUMNS =
  'id, full_name, email, role, account_status, learning_focus, weekly_goal_hours, created_at, updated_at, last_login_at';

function isMissingColumnError(error) {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

function normalizeProfile(row) {
  if (!row) return null;
  return {
    role: 'learner',
    account_status: 'active',
    last_login_at: null,
    ...row,
  };
}

function requireClient(clientOverride) {
  const client = clientOverride || getSupabaseClient();
  if (!client) {
    return {
      client: null,
      error: new Error('Supabase client is not initialized.'),
    };
  }
  return { client, error: null };
}

/**
 * Fetches the authenticated user's profile row (enforced by RLS).
 */
export async function getProfile(userId, clientOverride = null) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { profile: null, error: clientError };

  try {
    let { data, error } = await client
      .from(TABLE_NAME)
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const fallback = await client
        .from(TABLE_NAME)
        .select(BASE_PROFILE_COLUMNS)
        .eq('id', userId)
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      return { profile: null, error };
    }

    return { profile: normalizeProfile(data), error: null };
  } catch (error) {
    logger.error('Failed to fetch profile:', error);
    return { profile: null, error };
  }
}

/**
 * Creates a profile row if the auth trigger has not yet populated one.
 */
export async function ensureProfile(user, clientOverride = null) {
  if (!user?.id) {
    return { profile: null, error: new Error('Authenticated user ID is required.') };
  }

  const existing = await getProfile(user.id, clientOverride);
  if (existing.profile || existing.error) {
    return existing;
  }

  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { profile: null, error: clientError };

  const fallbackName =
    user.user_metadata?.full_name ||
    (user.email ? user.email.split('@')[0] : 'Learner');

  try {
    let { data, error } = await client
      .from(TABLE_NAME)
      .upsert(
        {
          id: user.id,
          full_name: fallbackName,
          email: user.email || '',
        },
        { onConflict: 'id' }
      )
      .select(PROFILE_COLUMNS)
      .single();

    if (error && isMissingColumnError(error)) {
      const fallback = await client
        .from(TABLE_NAME)
        .upsert(
          {
            id: user.id,
            full_name: fallbackName,
            email: user.email || '',
          },
          { onConflict: 'id' }
        )
        .select(BASE_PROFILE_COLUMNS)
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      return { profile: null, error };
    }

    return { profile: normalizeProfile(data), error: null };
  } catch (error) {
    logger.error('Failed to ensure profile:', error);
    return { profile: null, error };
  }
}

/**
 * Updates the authenticated user's profile fields and syncs auth display metadata.
 */
export async function updateProfile(
  userId,
  { fullName, learningFocus = '', weeklyGoalHours = 5 },
  clientOverride = null
) {
  const { client, error: clientError } = requireClient(clientOverride);
  if (clientError) return { profile: null, error: clientError };

  const trimmedName = fullName.trim();
  const trimmedFocus = String(learningFocus || '').trim();
  const numericHours = Number(weeklyGoalHours);

  try {
    let { data, error } = await client
      .from(TABLE_NAME)
      .update({
        full_name: trimmedName,
        learning_focus: trimmedFocus,
        weekly_goal_hours: numericHours,
      })
      .eq('id', userId)
      .select(PROFILE_COLUMNS)
      .single();

    if (error && isMissingColumnError(error)) {
      const fallback = await client
        .from(TABLE_NAME)
        .update({
          full_name: trimmedName,
          learning_focus: trimmedFocus,
          weekly_goal_hours: numericHours,
        })
        .eq('id', userId)
        .select(BASE_PROFILE_COLUMNS)
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      return { profile: null, error };
    }

    // Keep Supabase Auth user_metadata in sync with profile name
    if (client.auth?.updateUser) {
      await client.auth.updateUser({ data: { full_name: trimmedName } });
    }

    return { profile: normalizeProfile(data), error: null };
  } catch (error) {
    logger.error('Failed to update profile:', error);
    return { profile: null, error };
  }
}
