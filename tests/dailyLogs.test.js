import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateDailyLogStats,
  createDailyLog,
  deleteDailyLog,
  formatDailyLogErrorMessage,
  formatDuration,
  groupLogsByDate,
  isDuplicateDailyLog,
  listDailyLogs,
  updateDailyLog,
} from '../js/services/dailyLogService.js';
import {
  calculateSkillProgressFromTasks,
  syncSkillProgressFromTasks,
} from '../js/services/skillService.js';
import { validateDailyLogForm } from '../js/utils/validators.js';

/**
 * In-memory Supabase simulator for skills, learning_tasks, and daily_learning_logs.
 */
function createMockProgressClient({ initialSkills = [], initialTasks = [] } = {}) {
  const tables = {
    skills: [...initialSkills],
    learning_tasks: [...initialTasks],
    daily_learning_logs: [],
  };
  let seq = 1;

  return {
    tables,
    from(table) {
      const store = tables[table];
      assert.ok(store, `Unexpected table: ${table}`);

      return {
        select() {
          const filters = {};
          const orders = [];
          const query = {
            eq(col, val) {
              filters[col] = val;
              return query;
            },
            order(col, { ascending = true } = {}) {
              orders.push({ col, ascending });
              return query;
            },
            then(resolve) {
              let matched = store.filter((r) =>
                Object.entries(filters).every(([k, v]) => r[k] === v)
              );
              if (orders.length > 0) {
                matched = matched.slice().sort((a, b) => {
                  for (const { col, ascending } of orders) {
                    if (a[col] !== b[col]) {
                      const cmp = a[col] < b[col] ? -1 : 1;
                      return ascending ? cmp : -cmp;
                    }
                  }
                  return 0;
                });
              }
              return Promise.resolve({ data: matched, error: null }).then(resolve);
            },
          };
          return query;
        },

        insert(row) {
          // Enforce DB-level unique duplicate checks matching 004_create_daily_logs.sql
          if (table === 'daily_learning_logs') {
            const dup = store.some((existing) => {
              if (
                existing.user_id !== row.user_id ||
                existing.log_date !== row.log_date ||
                existing.skill_id !== row.skill_id
              ) {
                return false;
              }
              if (row.task_id) return existing.task_id === row.task_id;
              return (
                !existing.task_id &&
                existing.topic_learned.trim().toLowerCase() ===
                  row.topic_learned.trim().toLowerCase()
              );
            });

            if (dup) {
              return {
                select() {
                  return {
                    async single() {
                      return {
                        data: null,
                        error: { code: '23505', message: 'duplicate key value' },
                      };
                    },
                  };
                },
              };
            }
          }

          const created = {
            id: `${table}-${seq++}`,
            ...row,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          store.push(created);
          return {
            select() {
              return {
                async single() {
                  return { data: created, error: null };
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

test('Daily log form validator validates duration, URLs, and required fields', () => {
  const invalid = validateDailyLogForm({
    logDate: '',
    skillId: '',
    topicLearned: 'A',
    durationMinutes: 0,
    summary: 'No',
    resourceUrl: 'javascript:alert(1)',
    evidenceUrl: 'not-a-url',
    taskStatus: 'Unknown',
  });

  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.logDate);
  assert.ok(invalid.errors.skillId);
  assert.ok(invalid.errors.topicLearned);
  assert.ok(invalid.errors.durationMinutes);
  assert.ok(invalid.errors.summary);
  assert.ok(invalid.errors.resourceUrl);
  assert.ok(invalid.errors.evidenceUrl);
  assert.ok(invalid.errors.taskStatus);

  const valid = validateDailyLogForm({
    logDate: '2026-11-30',
    skillId: 'skill-1',
    topicLearned: 'Supabase RLS Policies',
    durationMinutes: 75,
    summary: 'Implemented and tested per-user row policies.',
    resourceUrl: 'https://supabase.com/docs/guides/auth/row-level-security',
    evidenceUrl: 'https://github.com/example/skill-tracker',
    taskStatus: 'Completed',
  });
  assert.equal(valid.isValid, true);
});

test('Progress calculation accurately computes completed / total tasks (10 tasks, 5 completed = 50%)', () => {
  const tasks = Array.from({ length: 10 }, (_, idx) => ({
    id: `t-${idx + 1}`,
    status: idx < 5 ? 'Completed' : 'In Progress',
  }));

  const stats = calculateSkillProgressFromTasks(tasks);
  assert.deepEqual(stats, {
    totalTasks: 10,
    completedTasks: 5,
    progressPercentage: 50,
  });

  assert.deepEqual(calculateSkillProgressFromTasks([]), {
    totalTasks: 0,
    completedTasks: 0,
    progressPercentage: 0,
  });
});

test('Daily log creation prevents duplicates, updates task status, and recalculates skill progress', async () => {
  const userId = 'user-1';
  const skillId = 'skill-sql';

  const initialTasks = Array.from({ length: 10 }, (_, idx) => ({
    id: `task-${idx + 1}`,
    user_id: userId,
    skill_id: skillId,
    week_number: 1,
    title: `SQL Task ${idx + 1}`,
    status: idx < 4 ? 'Completed' : 'Not Started',
  }));

  const client = createMockProgressClient({
    initialSkills: [
      {
        id: skillId,
        user_id: userId,
        name: 'SQL',
        category: 'Database',
        current_level: 'Beginner',
        target_level: 'Intermediate',
        start_date: '2026-11-01',
        target_date: '2026-12-31',
        objective: 'Learn SQL',
        status: 'in_progress',
        progress_percentage: 40,
      },
    ],
    initialTasks,
  });

  // 1. Create daily log completing task-5 -> 5 / 10 completed = 50%
  const res1 = await createDailyLog(
    userId,
    {
      logDate: '2026-11-30',
      skillId,
      taskId: 'task-5',
      topicLearned: 'Joins & Subqueries',
      durationMinutes: 90,
      summary: 'Practiced INNER JOIN and LEFT JOIN queries.',
      difficulties: 'Handling NULL values in outer joins.',
      resourceUrl: 'https://www.postgresql.org/docs/',
      evidenceUrl: 'https://github.com/example/sql-notes',
      taskStatus: 'Completed',
    },
    [],
    client
  );

  assert.equal(res1.error, null);
  assert.equal(res1.updatedTask.status, 'Completed');
  assert.equal(res1.syncedSkill.progress_percentage, 50);

  // 2. Duplicate prevention for same date, skill, and task
  assert.equal(
    isDuplicateDailyLog([res1.log], {
      logDate: '2026-11-30',
      skillId,
      taskId: 'task-5',
      topicLearned: 'Joins & Subqueries',
    }),
    true
  );

  const dupTaskAttempt = await createDailyLog(
    userId,
    {
      logDate: '2026-11-30',
      skillId,
      taskId: 'task-5',
      topicLearned: 'Different wording',
      durationMinutes: 30,
      summary: 'Duplicate task log attempt.',
      taskStatus: 'Completed',
    },
    [res1.log],
    client
  );
  assert.match(dupTaskAttempt.error.message, /duplicate/i);

  // 3. Log general topic without task, then block duplicate general topic on same date
  const res2 = await createDailyLog(
    userId,
    {
      logDate: '2026-11-29',
      skillId,
      taskId: null,
      topicLearned: 'Database Indexing',
      durationMinutes: 45,
      summary: 'Reviewed B-tree index basics.',
      taskStatus: 'In Progress',
    },
    [res1.log],
    client
  );
  assert.equal(res2.error, null);

  // Also test DB-level duplicate rejection when empty existingLogs array is passed
  const dbDupAttempt = await createDailyLog(
    userId,
    {
      logDate: '2026-11-29',
      skillId,
      taskId: null,
      topicLearned: '  database indexing ',
      durationMinutes: 20,
      summary: 'Should fail unique index.',
      taskStatus: 'In Progress',
    },
    [],
    client
  );
  assert.match(dbDupAttempt.error.message, /duplicate/i);

  // 4. Verify chronological list, calendar grouping, stats, and delete
  const { logs } = await listDailyLogs(userId, client);
  assert.equal(logs.length, 2);
  assert.equal(logs[0].log_date, '2026-11-30');

  const grouped = groupLogsByDate(logs);
  assert.equal(grouped.get('2026-11-30').length, 1);
  assert.equal(grouped.get('2026-11-29').length, 1);

  const stats = calculateDailyLogStats(logs);
  assert.deepEqual(stats, {
    totalSessions: 2,
    totalMinutes: 135,
    activeDays: 2,
  });
  assert.equal(formatDuration(135), '2h 15m');

  // Direct sync test when remaining tasks are completed -> 100% & status='completed'
  for (const t of client.tables.learning_tasks) {
    t.status = 'Completed';
  }
  const fullSync = await syncSkillProgressFromTasks(userId, skillId, client);
  assert.equal(fullSync.progressPercentage, 100);
  assert.equal(fullSync.skill.status, 'completed');

  const delRes = await deleteDailyLog(res2.log.id, userId, client);
  assert.equal(delRes.error, null);
  const afterDel = await listDailyLogs(userId, client);
  assert.equal(afterDel.logs.length, 1);
});

test('Daily log update edits record details, updates linked task status, and maps errors cleanly', async () => {
  const userId = 'user-1';
  const skillId = 'skill-js';

  const client = createMockProgressClient({
    initialSkills: [
      {
        id: skillId,
        user_id: userId,
        name: 'JavaScript',
        category: 'Frontend',
        current_level: 'Beginner',
        target_level: 'Intermediate',
        start_date: '2026-11-01',
        target_date: '2026-12-31',
        objective: 'Master async JS',
        status: 'in_progress',
        progress_percentage: 0,
      },
    ],
    initialTasks: [
      {
        id: 'task-a',
        user_id: userId,
        skill_id: skillId,
        week_number: 1,
        title: 'Promises',
        status: 'In Progress',
      },
      {
        id: 'task-b',
        user_id: userId,
        skill_id: skillId,
        week_number: 1,
        title: 'Async/Await',
        status: 'Not Started',
      },
    ],
  });

  const created = await createDailyLog(
    userId,
    {
      logDate: '2026-11-30',
      skillId,
      taskId: 'task-a',
      topicLearned: 'Promises chaining',
      durationMinutes: 45,
      summary: 'Practiced Promise.all and error handling.',
      taskStatus: 'In Progress',
    },
    [],
    client
  );
  assert.equal(created.error, null);

  // Editing the same record on the same date/skill/task should not self-conflict
  const updated = await updateDailyLog(
    created.log.id,
    userId,
    {
      logDate: '2026-11-30',
      skillId,
      taskId: 'task-a',
      topicLearned: 'Promises & Error Handling',
      durationMinutes: 90,
      summary: 'Completed Promise.all exercises and documented edge cases.',
      difficulties: 'Handling rejected promises inside Promise.allSettled.',
      resourceUrl: 'https://developer.mozilla.org/',
      evidenceUrl: 'https://github.com/example/promises',
      taskStatus: 'Completed',
    },
    [created.log],
    client
  );

  assert.equal(updated.error, null);
  assert.equal(updated.log.duration_minutes, 90);
  assert.equal(updated.log.topic_learned, 'Promises & Error Handling');
  assert.equal(updated.updatedTask.status, 'Completed');
  assert.equal(updated.syncedSkill.progress_percentage, 50);

  const friendlySchemaMsg = formatDailyLogErrorMessage(
    {
      code: 'PGRST205',
      message: "Could not find the table 'public.daily_learning_logs' in the schema cache",
    },
    'load daily learning records'
  );
  assert.match(friendlySchemaMsg, /supabase\/schema\.sql/i);
});
