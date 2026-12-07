import { getSupabaseClient } from './supabaseClient.js';
import { logger } from '../utils/logger.js';

const REALTIME_TABLES = [
  'skills',
  'learning_plans',
  'plan_weeks',
  'learning_tasks',
  'daily_learning_logs',
];

const ADMIN_REALTIME_TABLES = [
  'profiles',
  'skills',
  'learning_plans',
  'plan_weeks',
  'learning_tasks',
  'daily_learning_logs',
  'audit_events',
  'login_history',
];

const MONITORING_CHANNEL_NAME = 'skill-tracker-monitoring';

let activeChannel = null;
let activeClient = null;
let activeUserId = null;

let monitoringChannel = null;
let monitoringClient = null;
let adminChannel = null;
let adminClient = null;
let broadcastChannel = null;
let broadcastClient = null;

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
    isMonitoringSubscribed: Boolean(monitoringChannel),
    isAdminSubscribed: Boolean(adminChannel),
  };
}

/**
 * Emits a lightweight Realtime broadcast wake-up ping (containing no sensitive data)
 * when a learner mutates workspace records so read-only Professor monitors refresh automatically.
 */
export async function notifyMonitoringSync(tableName = 'workspace', clientOverride = null) {
  const client = clientOverride || getSupabaseClient();
  if (!client || typeof client.channel !== 'function') return;

  try {
    if (!broadcastChannel || broadcastClient !== client) {
      broadcastClient = client;
      broadcastChannel = client.channel(MONITORING_CHANNEL_NAME);
      if (typeof broadcastChannel.subscribe === 'function') {
        broadcastChannel.subscribe();
      }
    }
    if (typeof broadcastChannel.send === 'function') {
      await broadcastChannel.send({
        type: 'broadcast',
        event: 'learner_activity',
        payload: { table: tableName, ts: Date.now() },
      });
    }
  } catch (error) {
    logger.warn('Unable to send monitoring broadcast ping:', error);
  }
}

/**
 * Tears down Professor & Super Admin monitoring subscriptions cleanly.
 */
export async function unsubscribeFromMonitoringChannels() {
  const entries = [
    [monitoringChannel, monitoringClient],
    [adminChannel, adminClient],
    [broadcastChannel, broadcastClient],
  ];
  monitoringChannel = null;
  monitoringClient = null;
  adminChannel = null;
  adminClient = null;
  broadcastChannel = null;
  broadcastClient = null;

  for (const [ch, cli] of entries) {
    if (!ch) continue;
    try {
      const clientToUse = cli || getSupabaseClient();
      if (clientToUse?.removeChannel) {
        await clientToUse.removeChannel(ch);
      } else if (ch.unsubscribe) {
        await ch.unsubscribe();
      }
    } catch (error) {
      logger.warn('Error closing monitoring channel:', error);
    }
  }
}

/**
 * Subscribes Professor monitoring dashboard to real-time learner updates.
 */
export async function subscribeToProfessorMonitoring(
  { onUpdate, onStatusChange, includePostgresChanges = true } = {},
  clientOverride = null
) {
  const client = clientOverride || getSupabaseClient();
  if (!client || typeof client.channel !== 'function') {
    onStatusChange?.('disconnected');
    return null;
  }

  await unsubscribeFromMonitoringChannels();
  onStatusChange?.('connecting');

  const ch = client.channel(MONITORING_CHANNEL_NAME);
  ch.on('broadcast', { event: 'learner_activity' }, (payload) => {
    onUpdate?.('broadcast', payload);
  });

  // Subscribe to postgres_changes only for authenticated Supabase Auth sessions
  if (includePostgresChanges) {
    for (const table of REALTIME_TABLES) {
      ch.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          onUpdate?.(table, payload);
        }
      );
    }
  }

  monitoringChannel = ch;
  monitoringClient = client;

  ch.subscribe((status) => {
    if (monitoringChannel !== ch) return;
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

  return ch;
}

/**
 * Subscribes Super Admin dashboard to real-time user, audit, login, and learning updates.
 */
export async function subscribeToSuperAdminMonitoring(
  { onTableChange, onStatusChange, includePostgresChanges = true } = {},
  clientOverride = null
) {
  const client = clientOverride || getSupabaseClient();
  if (!client || typeof client.channel !== 'function') {
    onStatusChange?.('disconnected');
    return null;
  }

  await unsubscribeFromMonitoringChannels();
  onStatusChange?.('connecting');

  const ch = client.channel(MONITORING_CHANNEL_NAME);
  if (includePostgresChanges) {
    for (const table of ADMIN_REALTIME_TABLES) {
      ch.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          onTableChange?.(table, payload);
        }
      );
    }
  }
  ch.on('broadcast', { event: 'learner_activity' }, (payload) => {
    onTableChange?.('broadcast', payload);
  });

  adminChannel = ch;
  adminClient = client;

  ch.subscribe((status) => {
    if (adminChannel !== ch) return;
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

  return ch;
}
