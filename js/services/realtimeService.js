import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const REALTIME_TABLES = [
  'skills',
  'learning_plans',
  'plan_weeks',
  'learning_tasks',
  'daily_learning_logs',
];

let activeChannel = null;
let activeClient = null;
let activeUserId = null;

/**
 * Tears down any active Supabase Realtime channel subscription cleanly.
 */
export async function unsubscribeFromUserWorkspace() {
  if (!activeChannel) {
    activeUserId = null;
    activeClient = null;
    return;
  }

  const channelToClose = activeChannel;
  const clientToUse = activeClient || getSupabaseClient();

  activeChannel = null;
  activeUserId = null;
  activeClient = null;

  try {
    if (clientToUse?.removeChannel) {
      await clientToUse.removeChannel(channelToClose);
    } else if (channelToClose.unsubscribe) {
      await channelToClose.unsubscribe();
    }
  } catch (error) {
    logger.warn('Error removing Realtime channel:', error);
  }
}

/**
 * Subscribes to Supabase Realtime Postgres changes for the user's tables.
 * Guards against duplicate subscriptions for the same authenticated user.
 */
export async function subscribeToUserWorkspace(
  userId,
  { onTableChange, onStatusChange } = {},
  clientOverride = null
) {
  if (!userId) {
    await unsubscribeFromUserWorkspace();
    onStatusChange?.('disconnected');
    return null;
  }

  const client = clientOverride || getSupabaseClient();
  if (!client || typeof client.channel !== 'function') {
    onStatusChange?.('disconnected');
    return null;
  }

  // Prevent duplicate subscription for the same active user & client
  if (activeChannel && activeUserId === userId && activeClient === client) {
    return activeChannel;
  }

  // Clean up prior subscription before creating a new one
  await unsubscribeFromUserWorkspace();

  onStatusChange?.('connecting');

  const channel = client.channel(`skill-tracker-user-${userId}`);

  for (const table of REALTIME_TABLES) {
    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table,
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        if (typeof onTableChange === 'function') {
          onTableChange(table, payload);
        }
      }
    );
  }

  activeChannel = channel;
  activeClient = client;
  activeUserId = userId;

  channel.subscribe((status) => {
    if (activeChannel !== channel) return;
    if (status === 'SUBSCRIBED') {
      onStatusChange?.('connected');
    } else if (
      status === 'CHANNEL_ERROR' ||
      status === 'TIMED_OUT' ||
      status === 'CLOSED'
    ) {
      onStatusChange?.('error');
    }
  });

  return channel;
}

export function getActiveRealtimeSubscriptionInfo() {
  return {
    isSubscribed: Boolean(activeChannel),
    userId: activeUserId,
  };
}
