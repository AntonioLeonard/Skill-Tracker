import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculatePlanStats,
  calculateWeekStats,
  computeCurrentActiveWeek,
  computePlanTargetDate,
  computeWeekDateRange,
  countRemainingWeeks,
  createLearningPlan,
  createTask,
  deleteTask,
  getPlanBySkill,
  getUpcomingTasks,
  getWeekDetailsSummary,
  saveWeekDetails,
  updateLearningPlan,
  updateTask,
} from '../js/services/plannerService.js';
import { resolveAuthRedirect } from '../js/modules/authGuard.js';
import {
  validateLearningPlanForm,
  validateTaskForm,
} from '../js/utils/validators.js';

/**
 * In-memory Supabase planner tables simulator with shared persistence.
 */
function createMockPlannerEnvironment() {
  const tables = {
    learning_plans: [],
    plan_weeks: [],
    learning_tasks: [],
  };
  let seq = 1;

  function createClientInstance() {
    return {
      from(table) {
        assert.ok(Object.prototype.hasOwnProperty.call(tables, table));
        const store = tables[table];

        return {
          select() {
            const filters = {};
            let orderCol = null;
            let orderAsc = true;

            const query = {
              eq(col, val) {
                filters[col] = val;
                return query;
              },
              order(col, { ascending = true } = {}) {
                orderCol = col;
                orderAsc = ascending;
                const matched = store
                  .filter((r) =>
                    Object.entries(filters).every(([k, v]) => r[k] === v)
                  )
                  .slice()
                  .sort((a, b) => {
                    if (a[orderCol] === b[orderCol]) return 0;
                    const cmp = a[orderCol] < b[orderCol] ? -1 : 1;
                    return orderAsc ? cmp : -cmp;
                  });
                return Promise.resolve({ data: matched, error: null });
              },
              async maybeSingle() {
                const found = store.find((r) =>
                  Object.entries(filters).every(([k, v]) => r[k] === v)
                );
                return { data: found || null, error: null };
              },
            };
            return query;
          },

          insert(payload) {
            const inputRows = Array.isArray(payload) ? payload : [payload];
            const inserted = inputRows.map((row) => {
              const record = {
                id: `${table}-${seq++}`,
                ...row,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              };
              store.push(record);
              return record;
            });

            return {
              select() {
                if (Array.isArray(payload)) {
                  return Promise.resolve({ data: inserted, error: null });
                }
                return {
                  async single() {
                    return { data: inserted[0], error: null };
                  },
                };
              },
            };
          },

          update(patch) {
            const filters = {};
            const query = {
              eq(col, val) {
                filters[col] = val;
                return query;
              },
              select() {
                return {
                  async single() {
                    const idx = store.findIndex((r) =>
                      Object.entries(filters).every(([k, v]) => r[k] === v)
                    );
                    if (idx === -1) {
                      return { data: null, error: { message: 'Record not found' } };
                    }
                    store[idx] = {
                      ...store[idx],
                      ...patch,
                      updated_at: new Date().toISOString(),
                    };
                    return { data: store[idx], error: null };
                  },
                };
              },
            };
            return query;
          },

          delete() {
            const filters = {};
            const query = {
              eq(col, val) {
                filters[col] = val;
                if (Object.keys(filters).length === 2) {
                  const idx = store.findIndex((r) =>
                    Object.entries(filters).every(([k, v]) => r[k] === v)
                  );
                  if (idx !== -1) store.splice(idx, 1);
                  return Promise.resolve({ error: null });
                }
                return query;
              },
            };
            return query;
          },
        };
      },
    };
  }

  return { createClientInstance };
}

test('Planner & task validators enforce week range, deadline bounds, and priorities', () => {
  const badPlan = validateLearningPlanForm({ title: 'JS', startDate: '' });
  assert.equal(badPlan.isValid, false);

  const badTask = validateTaskForm({
    title: 'A',
    skillId: '',
    weekNumber: 15,
    plannedDate: '2026-06-15',
    deadline: '2026-06-10',
    priority: 'Urgent',
    status: 'Done',
  });
  assert.equal(badTask.isValid, false);
  assert.ok(badTask.errors.title);
  assert.ok(badTask.errors.skillId);
  assert.ok(badTask.errors.weekNumber);
  assert.ok(badTask.errors.deadline);
  assert.ok(badTask.errors.priority);
  assert.ok(badTask.errors.status);

  const goodTask = validateTaskForm({
    title: 'Build ES Module Router',
    skillId: 'skill-1',
    weekNumber: 3,
    plannedDate: '2026-06-10',
    deadline: '2026-06-14',
    priority: 'High',
    status: 'Not Started',
  });
  assert.equal(goodTask.isValid, true);
  assert.equal(resolveAuthRedirect('/planner', false), '/login');
  assert.equal(resolveAuthRedirect('/planner', true), null);
});

test('12-week plan creation, weekly objectives/topics, task CRUD, persistence, and manual completion', async () => {
  const env = createMockPlannerEnvironment();
  const client = env.createClientInstance();
  const userId = 'user-1';
  const skillId = 'skill-js';

  // 1. Create 12-week plan and verify Weeks 1..12 exist
  const created = await createLearningPlan(
    userId,
    skillId,
    { title: 'JavaScript 12-Week Roadmap', startDate: '2026-05-01' },
    client
  );
  assert.equal(created.error, null);
  assert.equal(created.weeks.length, 12);
  assert.equal(created.weeks[0].week_number, 1);
  assert.equal(created.weeks[11].week_number, 12);

  // 2. Save Week 1 objective & topics
  const week1 = created.weeks[0];
  const savedWeek = await saveWeekDetails(
    week1.id,
    userId,
    {
      objective: 'Master core syntax, closures, and array methods.',
      topics: ['Variables & Scope', 'Closures', 'Array.map/filter/reduce'],
    },
    client
  );
  assert.equal(savedWeek.error, null);
  assert.equal(savedWeek.week.topics.length, 3);

  // 3. Create tasks (including one with a past deadline to prove NO auto-completion)
  const pastTaskRes = await createTask(
    userId,
    created.plan.id,
    {
      title: 'Practice Closure Exercises',
      description: 'Complete 10 closure drills.',
      skillId,
      weekNumber: 1,
      plannedDate: '2020-01-01',
      deadline: '2020-01-05',
      priority: 'High',
      status: 'Not Started',
    },
    client
  );
  assert.equal(pastTaskRes.error, null);
  assert.equal(pastTaskRes.task.status, 'Not Started');

  const week2TaskRes = await createTask(
    userId,
    created.plan.id,
    {
      title: 'Build Async Fetch Wrapper',
      description: 'Implement error handling with fetch.',
      skillId,
      weekNumber: 2,
      plannedDate: '2026-12-01',
      deadline: '2026-12-05',
      priority: 'Medium',
      status: 'In Progress',
    },
    client
  );
  assert.equal(week2TaskRes.error, null);

  // 4. Reload from a fresh client instance to verify persistence
  const reloadedClient = env.createClientInstance();
  const loaded = await getPlanBySkill(userId, skillId, reloadedClient);
  assert.equal(loaded.error, null);
  assert.equal(loaded.plan.title, 'JavaScript 12-Week Roadmap');
  assert.equal(loaded.weeks[0].topics.length, 3);
  assert.equal(loaded.tasks.length, 2);

  // Confirm past-deadline task was NOT auto-completed
  const reloadedPastTask = loaded.tasks.find(
    (t) => t.id === pastTaskRes.task.id
  );
  assert.equal(reloadedPastTask.status, 'Not Started');

  // 5. Upcoming tasks sorting & stats
  const upcoming = getUpcomingTasks(loaded.tasks);
  assert.equal(upcoming.length, 2);
  assert.equal(upcoming[0].id, pastTaskRes.task.id);

  // 6. User manually marks task Completed and edits description
  const updated = await updateTask(
    pastTaskRes.task.id,
    userId,
    { status: 'Completed', priority: 'Low' },
    reloadedClient
  );
  assert.equal(updated.error, null);
  assert.equal(updated.task.status, 'Completed');

  const statsAfterComplete = calculatePlanStats([
    updated.task,
    week2TaskRes.task,
  ]);
  assert.deepEqual(statsAfterComplete, {
    total: 2,
    notStarted: 0,
    inProgress: 1,
    completed: 1,
    percentage: 50,
  });

  const week1Stats = calculateWeekStats([updated.task, week2TaskRes.task], 1);
  assert.deepEqual(week1Stats, { total: 1, completed: 1, percentage: 100 });

  // 7. Delete task
  const delRes = await deleteTask(week2TaskRes.task.id, userId, reloadedClient);
  assert.equal(delRes.error, null);

  const afterDel = await getPlanBySkill(userId, skillId, reloadedClient);
  assert.equal(afterDel.tasks.length, 1);
});

test('12-week plan overview, metadata updates, weekly titles, and remaining weeks compute accurately without date auto-completion', async () => {
  const env = createMockPlannerEnvironment();
  const client = env.createClientInstance();
  const userId = 'user-1';
  const skillId = 'skill-ts';

  const created = await createLearningPlan(
    userId,
    skillId,
    {
      title: 'TypeScript 12-Week Plan',
      startDate: '2026-05-01',
      targetDate: '2026-07-24',
      objective: 'Build type-safe full-stack apps.',
    },
    client
  );
  assert.equal(created.error, null);
  assert.equal(created.plan.target_date, '2026-07-24');
  assert.equal(created.plan.objective, 'Build type-safe full-stack apps.');

  const updatedPlan = await updateLearningPlan(
    created.plan.id,
    userId,
    {
      title: 'TypeScript Mastery Plan',
      startDate: '2026-05-01',
      targetDate: '2026-07-31',
      objective: 'Master generics, narrowing, and type-safe APIs.',
    },
    client
  );
  assert.equal(updatedPlan.error, null);
  assert.equal(updatedPlan.plan.title, 'TypeScript Mastery Plan');
  assert.equal(updatedPlan.plan.target_date, '2026-07-31');

  const savedWeek1 = await saveWeekDetails(
    created.weeks[0].id,
    userId,
    {
      title: 'Foundations & Basic Types',
      objective: 'Understand primitives, unions, and interfaces.',
    },
    client
  );
  assert.equal(savedWeek1.error, null);
  assert.equal(savedWeek1.week.title, 'Foundations & Basic Types');

  assert.equal(computePlanTargetDate('2026-05-01'), '2026-07-23');
  assert.deepEqual(computeWeekDateRange('2026-05-01', 2), {
    weekStart: '2026-05-08',
    weekDeadline: '2026-05-14',
  });
  assert.equal(
    computeCurrentActiveWeek('2026-05-01', new Date('2026-05-15T12:00:00')),
    3
  );

  // Even with a past deadline, week 1 with incomplete task stays 'In Progress' (not Completed)
  const tasks = [
    { week_number: 1, status: 'Completed', deadline: '2020-01-01' },
    { week_number: 1, status: 'Not Started', deadline: '2020-01-02' },
    { week_number: 2, status: 'Completed', deadline: '2026-06-01' },
  ];
  assert.deepEqual(getWeekDetailsSummary(tasks, 1), {
    total: 2,
    completed: 1,
    inProgress: 0,
    pending: 1,
    percentage: 50,
    status: 'In Progress',
  });
  assert.equal(getWeekDetailsSummary(tasks, 2).status, 'Completed');
  assert.equal(getWeekDetailsSummary(tasks, 3).status, 'Not Started');
  assert.equal(countRemainingWeeks(tasks), 11);
});
