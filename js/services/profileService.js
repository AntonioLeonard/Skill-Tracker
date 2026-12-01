import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const TABLE_NAME = 'profiles';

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
    const { data, error } = await client
      .from(TABLE_NAME)
      .select('id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      return { profile: null, error };
    }

    return { profile: data ?? null, error: null };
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
    const { data, error } = await client
      .from(TABLE_NAME)
      .upsert(
        {
          id: user.id,
          full_name: fallbackName,
          email: user.email || '',
        },
        { onConflict: 'id' }
      )
      .select('id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at')
      .single();

    if (error) {
      return { profile: null, error };
    }

    return { profile: data, error: null };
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
    const { data, error } = await client
      .from(TABLE_NAME)
      .update({
        full_name: trimmedName,
        learning_focus: trimmedFocus,
        weekly_goal_hours: numericHours,
      })
      .eq('id', userId)
      .select('id, full_name, email, learning_focus, weekly_goal_hours, created_at, updated_at')
      .single();

    if (error) {
      return { profile: null, error };
    }

    // Keep Supabase Auth user_metadata in sync with profile name
    if (client.auth?.updateUser) {
      await client.auth.updateUser({ data: { full_name: trimmedName } });
    }

    return { profile: data, error: null };
  } catch (error) {
    logger.error('Failed to update profile:', error);
    return { profile: null, error };
  }
}
