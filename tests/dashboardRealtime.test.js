import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyRealtimeRecordChange,
  buildWeeklyActivitySeries,
  computeDashboardMetrics,
} from '../js/modules/dashboardMetrics.js';
import {
  getActiveRealtimeSubscriptionInfo,
  subscribeToUserWorkspace,
  unsubscribeFromUserWorkspace,
} from '../js/services/realtimeService.js';

/**
 * Simulated Supabase Realtime hub to verify multi-device synchronization,
 * duplicate-subscription prevention, and channel cleanup.
 */
function createMockRealtimeClient() {
  const channels = [];
  const removedChannels = [];

  return {
    channels,
    removedChannels,
    channel(name) {
      const bindings = [];
      let statusCallback = null;

      const ch = {
        name,
        bindings,
        on(type, filterConfig, handler) {
          bindings.push({ type, filterConfig, handler });
          return ch;
        },
        subscribe(cb) {
          statusCallback = cb;
          cb?.('SUBSCRIBED');
          return ch;
        },
        emit(table, payload) {
          for (const b of bindings) {
            if (b.filterConfig.table === table) {
              b.handler(payload);
            }
          }
        },
        emitStatus(status) {
          statusCallback?.(status);
        },
      };

      channels.push(ch);
      return ch;
    },
    async removeChannel(ch) {
      removedChannels.push(ch);
    },
  };
}

test('Dashboard metrics handle zero-task and empty states without NaN', () => {
  const metrics = computeDashboardMetrics({
    skills: [{ id: 's1', name: 'SQL', category: 'Database' }],
    allPlans: [],
    allTasks: [],
    dailyLogs: [],
    referenceDate: new Date('2026-11-30T12:00:00'),
  });

  assert.equal(metrics.totalSkills, 1);
  assert.equal(metrics.activePlansCount, 0);
  assert.equal(metrics.totalTasks, 0);
  assert.equal(metrics.completedTasks, 0);
  assert.equal(metrics.overallProgress, 0);
  assert.equal(metrics.totalLearningHours, 0);
  assert.equal(metrics.skillProgressList[0].progress, 0);
  assert.equal(metrics.weeklyActivity.length, 7);
  assert.equal(metrics.timelineWeeks.length, 12);
});

test('Dashboard metrics calculate KPIs, weekly hours, skill progress, and 12-week timeline accurately', () => {
  const skills = [
    { id: 's1', name: 'JavaScript', category: 'Frontend' },
    { id: 's2', name: 'Python', category: 'Programming' },
    { id: 's3', name: 'SQL', category: 'Database' }, // zero-task skill
  ];
  const allPlans = [{ id: 'p1', skill_id: 's1' }, { id: 'p2', skill_id: 's2' }];
  const allTasks = [
    { id: 't1', skill_id: 's1', week_number: 1, title: 'Closures', deadline: '2026-12-01', priority: 'High', status: 'Completed' },
    { id: 't2', skill_id: 's1', week_number: 1, title: 'Promises', deadline: '2026-12-03', priority: 'Medium', status: 'In Progress' },
    { id: 't3', skill_id: 's2', week_number: 2, title: 'Decorators', deadline: '2026-12-02', priority: 'High', status: 'Completed' },
    { id: 't4', skill_id: 's2', week_number: 2, title: 'AsyncIO', deadline: '2026-12-05', priority: 'Low', status: 'Not Started' },
  ];
  const dailyLogs = [
    { id: 'l1', skill_id: 's1', log_date: '2026-11-30', topic_learned: 'Closures', duration_minutes: 90, created_at: '2026-11-30T10:00:00Z' },
    { id: 'l2', skill_id: 's2', log_date: '2026-11-28', topic_learned: 'Decorators', duration_minutes: 60, created_at: '2026-11-28T10:00:00Z' },
    { id: 'l3', skill_id: 's1', log_date: '2026-11-10', topic_learned: 'Old Session', duration_minutes: 30, created_at: '2026-11-10T10:00:00Z' },
  ];

  const metrics = computeDashboardMetrics({
    skills,
    allPlans,
    allTasks,
    dailyLogs,
    referenceDate: new Date('2026-11-30T12:00:00'),
  });

  assert.equal(metrics.totalSkills, 3);
  assert.equal(metrics.activePlansCount, 2);
  assert.equal(metrics.completedTasks, 2);
  assert.equal(metrics.totalTasks, 4);
  assert.equal(metrics.overallProgress, 50); // 2 / 4 * 100
  assert.equal(metrics.totalLearningHours, 3.0); // 180 mins = 3.0 hrs
  assert.equal(metrics.weeklyHours, 2.5); // 90 + 60 = 150 mins = 2.5 hrs

  assert.deepEqual(
    metrics.skillProgressList.map((s) => ({ name: s.name, progress: s.progress })),
    [
      { name: 'JavaScript', progress: 50 },
      { name: 'Python', progress: 50 },
      { name: 'SQL', progress: 0 },
    ]
  );

  assert.equal(metrics.recentActivities[0].id, 'l1');
  assert.equal(metrics.upcomingDeadlines.length, 2);
  assert.equal(metrics.upcomingDeadlines[0].id, 't2');
  assert.equal(metrics.timelineWeeks[0].completed, 1);
  assert.equal(metrics.timelineWeeks[0].total, 2);
  assert.equal(metrics.timelineWeeks[0].percentage, 50);
  assert.equal(metrics.timelineWeeks[1].completed, 1);
  assert.equal(metrics.timelineWeeks[1].total, 2);

  const weekly = buildWeeklyActivitySeries(
    dailyLogs,
    new Date('2026-11-30T12:00:00')
  );
  assert.equal(weekly[6].date, '2026-11-30');
  assert.equal(weekly[6].minutes, 90);
});

test('Realtime merge helper applies INSERT, UPDATE, and DELETE without duplicate rows', () => {
  let tasks = [{ id: 't1', title: 'Task 1', status: 'Not Started' }];

  // Duplicate INSERT for existing row updates cleanly instead of duplicating
  tasks = applyRealtimeRecordChange(tasks, 'INSERT', {
    id: 't1',
    title: 'Task 1',
    status: 'In Progress',
  });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'In Progress');

  // New INSERT adds row
  tasks = applyRealtimeRecordChange(tasks, 'INSERT', {
    id: 't2',
    title: 'Task 2',
    status: 'Not Started',
  });
  assert.equal(tasks.length, 2);

  // UPDATE modifies row
  tasks = applyRealtimeRecordChange(tasks, 'UPDATE', {
    id: 't2',
    title: 'Task 2',
    status: 'Completed',
  });
  assert.equal(tasks.find((t) => t.id === 't2').status, 'Completed');

  // DELETE removes row
  tasks = applyRealtimeRecordChange(tasks, 'DELETE', null, { id: 't1' });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, 't2');
});

test('Realtime subscription prevents duplicates, cleans up on sign-out, and syncs across devices', async () => {
  const client = createMockRealtimeClient();
  const statuses = [];
  let deviceBState = {
    skills: [{ id: 's1', name: 'JS', category: 'Frontend' }],
    allPlans: [],
    allTasks: [],
    dailyLogs: [],
  };

  const ch1 = await subscribeToUserWorkspace(
    'user-1',
    {
      onStatusChange: (s) => statuses.push(s),
      onTableChange(table, payload) {
        if (table === 'learning_tasks') {
          deviceBState.allTasks = applyRealtimeRecordChange(
            deviceBState.allTasks,
            payload.eventType,
            payload.new,
            payload.old
          );
        } else if (table === 'daily_learning_logs') {
          deviceBState.dailyLogs = applyRealtimeRecordChange(
            deviceBState.dailyLogs,
            payload.eventType,
            payload.new,
            payload.old,
            { prependOnInsert: true }
          );
        }
      },
    },
    client
  );

  // Calling subscribe a second time for same user & client reuses active channel
  const ch2 = await subscribeToUserWorkspace('user-1', {}, client);
  assert.equal(ch1, ch2);
  assert.equal(client.channels.length, 1);
  assert.equal(getActiveRealtimeSubscriptionInfo().isSubscribed, true);
  assert.ok(statuses.includes('connected'));

  // Simulate Device A creating and completing a task + logging daily learning
  ch1.emit('learning_tasks', {
    eventType: 'INSERT',
    new: {
      id: 'task-remote-1',
      skill_id: 's1',
      week_number: 1,
      title: 'Remote Task',
      deadline: '2026-12-10',
      priority: 'High',
      status: 'Completed',
    },
  });
  ch1.emit('daily_learning_logs', {
    eventType: 'INSERT',
    new: {
      id: 'log-remote-1',
      skill_id: 's1',
      log_date: '2026-11-30',
      topic_learned: 'Realtime Sync',
      duration_minutes: 60,
    },
  });

  const syncedMetrics = computeDashboardMetrics({
    ...deviceBState,
    referenceDate: new Date('2026-11-30T12:00:00'),
  });
  assert.equal(syncedMetrics.completedTasks, 1);
  assert.equal(syncedMetrics.overallProgress, 100);
  assert.equal(syncedMetrics.totalLearningHours, 1.0);

  // Cleanup removes channel
  await unsubscribeFromUserWorkspace();
  assert.equal(client.removedChannels.length, 1);
  assert.equal(getActiveRealtimeSubscriptionInfo().isSubscribed, false);
});
