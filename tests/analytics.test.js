import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeAchievements,
  computeAnalyticsSnapshot,
  computeCompletedPlans,
  computeConsistencyMetrics,
  computeMonthlyHoursSeries,
  computeWeeklyHoursSeries,
  filterLearningHistory,
} from '../js/modules/analyticsMetrics.js';
import { resolveAuthRedirect } from '../js/modules/authGuard.js';

test('Analytics calculations return strict zeros and locked achievements when DB records are empty', () => {
  const snapshot = computeAnalyticsSnapshot({
    skills: [],
    allPlans: [],
    allTasks: [],
    dailyLogs: [],
    referenceDate: new Date('2026-11-30T12:00:00'),
  });

  assert.equal(snapshot.totalSessions, 0);
  assert.equal(snapshot.totalHours, 0);
  assert.equal(snapshot.currentWeekHours, 0);
  assert.equal(snapshot.currentMonthHours, 0);
  assert.equal(snapshot.completedPlans.length, 0);
  assert.equal(snapshot.consistency.activeDaysInWindow, 0);
  assert.equal(snapshot.consistency.currentStreak, 0);
  assert.equal(snapshot.consistency.longestStreak, 0);
  assert.ok(snapshot.achievements.every((a) => a.unlocked === false));
  assert.equal(resolveAuthRedirect('/analytics', false), '/login');
  assert.equal(resolveAuthRedirect('/analytics', true), null);
});

test('Weekly and monthly learning performance, consistency streaks, and completed 12-week plans compute accurately', () => {
  const ref = new Date('2026-11-30T12:00:00');
  const skills = [
    { id: 's1', name: 'JavaScript', category: 'Frontend', status: 'completed' },
    { id: 's2', name: 'SQL', category: 'Database', status: 'in_progress' },
  ];
  const allPlans = [
    { id: 'p1', skill_id: 's1', title: 'JS 12-Week Plan' },
    { id: 'p2', skill_id: 's2', title: 'SQL 12-Week Plan' },
    { id: 'p3', skill_id: 's2', title: 'Empty Plan (should not count completed)' },
  ];
  const allTasks = [
    { id: 't1', plan_id: 'p1', skill_id: 's1', week_number: 1, title: 'DOM', deadline: '2026-11-20', status: 'Completed' },
    { id: 't2', plan_id: 'p1', skill_id: 's1', week_number: 2, title: 'ESM', deadline: '2026-11-25', status: 'Completed' },
    { id: 't3', plan_id: 'p2', skill_id: 's2', week_number: 1, title: 'Joins', deadline: '2026-12-01', status: 'In Progress' },
    { id: 't4', plan_id: 'p2', skill_id: 's2', week_number: 2, title: 'RLS', deadline: '2026-12-05', status: 'Not Started' },
  ];
  const dailyLogs = [
    { id: 'l1', skill_id: 's1', log_date: '2026-11-30', topic_learned: 'ESM', duration_minutes: 120 },
    { id: 'l2', skill_id: 's1', log_date: '2026-11-29', topic_learned: 'DOM', duration_minutes: 90 },
    { id: 'l3', skill_id: 's2', log_date: '2026-11-28', topic_learned: 'Joins', duration_minutes: 60 },
    { id: 'l4', skill_id: 's1', log_date: '2026-10-15', topic_learned: 'Syntax', duration_minutes: 360 },
  ];

  const weekly = computeWeeklyHoursSeries(dailyLogs, 8, ref);
  assert.equal(weekly.length, 8);
  assert.equal(weekly[7].hours, 2.0); // Nov 30 (Monday) = 120 mins

  const monthly = computeMonthlyHoursSeries(dailyLogs, 6, ref);
  assert.equal(monthly.length, 6);
  assert.equal(monthly[5].hours, 4.5); // Nov: 120 + 90 + 60 = 270 mins = 4.5 hrs
  assert.equal(monthly[4].hours, 6.0); // Oct: 360 mins = 6.0 hrs

  const consistency = computeConsistencyMetrics(dailyLogs, 30, ref);
  assert.equal(consistency.cells.length, 30);
  assert.equal(consistency.activeDaysInWindow, 3);
  assert.equal(consistency.currentStreak, 3); // Nov 28, 29, 30
  assert.equal(consistency.longestStreak, 3);

  const plans = computeCompletedPlans(allPlans, allTasks, skills);
  assert.equal(plans.totalPlans, 3);
  assert.equal(plans.completedPlans.length, 1);
  assert.equal(plans.completedPlans[0].id, 'p1');

  const snapshot = computeAnalyticsSnapshot({
    skills,
    allPlans,
    allTasks,
    dailyLogs,
    referenceDate: ref,
  });
  assert.equal(snapshot.totalHours, 10.5);
  assert.deepEqual(snapshot.taskStats, {
    total: 4,
    completed: 2,
    inProgress: 1,
    notStarted: 1,
  });
});

test('Achievements unlock strictly when real milestones are reached and history filters cleanly', () => {
  const skills = [{ id: 's1', name: 'JS', status: 'completed' }];
  const allTasks = [
    { id: 't1', skill_id: 's1', status: 'Completed' },
    { id: 't2', skill_id: 's1', status: 'Completed' },
  ];
  const dailyLogs = [
    { id: 'l1', skill_id: 's1', log_date: '2026-11-30', duration_minutes: 600 },
  ];

  const allUnlocked = computeAchievements({ skills, allTasks, dailyLogs });
  assert.equal(allUnlocked.length, 5);
  assert.ok(allUnlocked.every((a) => a.unlocked === true));

  const partial = computeAchievements({
    skills: [{ id: 's1', name: 'JS', status: 'in_progress' }],
    allTasks: [
      { id: 't1', skill_id: 's1', status: 'Completed' },
      { id: 't2', skill_id: 's1', status: 'Not Started' },
    ],
    dailyLogs: [{ id: 'l1', skill_id: 's1', log_date: '2026-11-30', duration_minutes: 120 }],
  });
  const byId = Object.fromEntries(partial.map((a) => [a.id, a]));
  assert.equal(byId['first-task'].unlocked, true);
  assert.equal(byId['first-10-hours'].unlocked, false);
  assert.equal(byId['first-skill'].unlocked, false);
  assert.equal(byId['progress-50'].unlocked, true);
  assert.equal(byId['progress-100'].unlocked, false);

  const history = filterLearningHistory(
    [
      { id: '1', skill_id: 's1', log_date: '2026-11-01' },
      { id: '2', skill_id: 's2', log_date: '2026-11-15' },
      { id: '3', skill_id: 's1', log_date: '2026-11-28' },
    ],
    { skillId: 's1', fromDate: '2026-11-10', toDate: '2026-11-30' }
  );
  assert.equal(history.length, 1);
  assert.equal(history[0].id, '3');
});
