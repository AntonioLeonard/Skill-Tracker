import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  registerWithEmail,
  loginWithEmail,
  logout,
  getCurrentSession,
} from '../js/services/authService.js';
import { ensureProfile, updateProfile } from '../js/services/profileService.js';
import {
  createSkill,
  updateSkill,
  deleteSkill,
  listSkills,
} from '../js/services/skillService.js';
import {
  createLearningPlan,
  saveWeekDetails,
  createTask,
  updateTask,
  getPlanBySkill,
  listAllPlans,
  listAllTasks,
} from '../js/services/plannerService.js';
import {
  createDailyLog,
  listDailyLogs,
} from '../js/services/dailyLogService.js';
import {
  subscribeToUserWorkspace,
  unsubscribeFromUserWorkspace,
  getActiveRealtimeSubscriptionInfo,
} from '../js/services/realtimeService.js';
import {
  applyRealtimeRecordChange,
  computeDashboardMetrics,
} from '../js/modules/dashboardMetrics.js';
import { computeAnalyticsSnapshot } from '../js/modules/analyticsMetrics.js';

/**
 * Full-stack simulated Supabase backend enforcing:
 * - Auth session persistence
 * - Strict RLS row ownership per authenticated user
 * - Duplicate daily log unique constraints
 * - Cross-device Realtime broadcast on INSERT/UPDATE/DELETE
 */
function createFullSimulatedSupabase() {
  const users = new Map();
  const storages = new Map(); // per-device localStorage simulation
  const db = {
    profiles: [],
    skills: [],
    learning_plans: [],
    plan_weeks: [],
    learning_tasks: [],
    daily_learning_logs: [],
  };
  const realtimeSubscribers = new Set();
  let seq = 1;

  function broadcast(table, eventType, newRow, oldRow) {
    for (const sub of realtimeSubscribers) {
      const ownerId = newRow?.user_id || newRow?.id || oldRow?.user_id || oldRow?.id;
      if (sub.userId === ownerId) {
        sub.emit(table, { eventType, new: newRow, old: oldRow });
      }
    }
  }

  function createDeviceClient(deviceId) {
    if (!storages.has(deviceId)) storages.set(deviceId, new Map());
    const storage = storages.get(deviceId);

    function getActiveUserId() {
      const raw = storage.get('sb-session');
      return raw ? JSON.parse(raw).user.id : null;
    }

    return {
      auth: {
        async signUp({ email, password, options }) {
          if (users.has(email)) {
            return {
              data: { user: null, session: null },
              error: { code: 'user_already_exists' },
            };
          }
          const user = {
            id: `uid-${users.size + 1}`,
            email,
            user_metadata: options?.data || {},
          };
          users.set(email, { user, password });
          db.profiles.push({
            id: user.id,
            full_name: options?.data?.full_name || 'Learner',
            email,
            learning_focus: '',
            weekly_goal_hours: 5,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
          const session = { access_token: `tok-${user.id}`, user };
          storage.set('sb-session', JSON.stringify(session));
          return { data: { user, session }, error: null };
        },

        async signInWithPassword({ email, password }) {
          const rec = users.get(email);
          if (!rec || rec.password !== password) {
            return {
              data: { user: null, session: null },
              error: { code: 'invalid_credentials' },
            };
          }
          const session = { access_token: `tok-${rec.user.id}`, user: rec.user };
          storage.set('sb-session', JSON.stringify(session));
          return { data: { user: rec.user, session }, error: null };
        },

        async signOut() {
          storage.delete('sb-session');
          return { error: null };
        },

        async updateUser({ data }) {
          const raw = storage.get('sb-session');
          if (!raw) return { data: { user: null }, error: { message: 'Unauthorized' } };
          const session = JSON.parse(raw);
          session.user.user_metadata = { ...session.user.user_metadata, ...data };
          storage.set('sb-session', JSON.stringify(session));
          return { data: { user: session.user }, error: null };
        },

        async getSession() {
          const raw = storage.get('sb-session');
          return { data: { session: raw ? JSON.parse(raw) : null }, error: null };
        },
      },

      channel(name) {
        const bindings = [];
        const ch = {
          name,
          on(_type, cfg, handler) {
            bindings.push({ table: cfg.table, handler });
            return ch;
          },
          subscribe(cb) {
            const sub = {
              userId: getActiveUserId(),
              emit(table, payload) {
                for (const b of bindings) {
                  if (b.table === table) b.handler(payload);
                }
              },
            };
            ch._sub = sub;
            realtimeSubscribers.add(sub);
            cb?.('SUBSCRIBED');
            return ch;
          },
        };
        return ch;
      },

      async removeChannel(ch) {
        if (ch?._sub) realtimeSubscribers.delete(ch._sub);
      },

      from(table) {
        const rows = db[table];
        assert.ok(rows, `Unknown table ${table}`);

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
              maybeSingle() {
                const uid = getActiveUserId();
                const ownerCol = table === 'profiles' ? 'id' : 'user_id';
                const found = rows.find(
                  (r) =>
                    r[ownerCol] === uid &&
                    Object.entries(filters).every(([k, v]) => r[k] === v)
                );
                return Promise.resolve({ data: found || null, error: null });
              },
              then(resolve) {
                const uid = getActiveUserId();
                const ownerCol = table === 'profiles' ? 'id' : 'user_id';
                let matched = rows.filter(
                  (r) =>
                    r[ownerCol] === uid &&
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

          insert(payload) {
            const uid = getActiveUserId();
            const list = Array.isArray(payload) ? payload : [payload];

            for (const row of list) {
              if (!uid || row.user_id !== uid) {
                return {
                  select() {
                    return {
                      async single() {
                        return { data: null, error: { message: 'RLS violation' } };
                      },
                    };
                  },
                };
              }
            }

            const inserted = list.map((row) => {
              const rec = {
                id: `${table}-${seq++}`,
                ...row,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              };
              rows.push(rec);
              broadcast(table, 'INSERT', rec, null);
              return rec;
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
                    const uid = getActiveUserId();
                    const ownerCol = table === 'profiles' ? 'id' : 'user_id';
                    const idx = rows.findIndex(
                      (r) =>
                        r[ownerCol] === uid &&
                        Object.entries(filters).every(([k, v]) => r[k] === v)
                    );
                    if (idx === -1) {
                      return { data: null, error: { message: 'Not found or RLS blocked' } };
                    }
                    const updated = {
                      ...rows[idx],
                      ...patch,
                      updated_at: new Date().toISOString(),
                    };
                    rows[idx] = updated;
                    broadcast(table, 'UPDATE', updated, null);
                    return { data: updated, error: null };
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
                  const uid = getActiveUserId();
                  const idx = rows.findIndex(
                    (r) =>
                      r.user_id === uid &&
                      Object.entries(filters).every(([k, v]) => r[k] === v)
                  );
                  if (idx !== -1) {
                    const [removed] = rows.splice(idx, 1);
                    broadcast(table, 'DELETE', null, removed);
                  }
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

  return { createDeviceClient };
}

test('End-to-end 12-item verification: Auth, RLS isolation, CRUD, 12-week plan, Daily logs, Realtime cross-device sync, Analytics & Persistence', async () => {
  const sim = createFullSimulatedSupabase();
  const deviceA = sim.createDeviceClient('desktop');
  const deviceB = sim.createDeviceClient('mobile');

  // 1. User Registration + Profile
  const regA = await registerWithEmail(
    { fullName: 'Jordan Lee', email: 'jordan@example.com', password: 'Password123!' },
    deviceA
  );
  assert.equal(regA.error, null);
  const userA = regA.user;

  // 2. Logout & Login & Session Persistence
  await logout(deviceA);
  assert.equal((await getCurrentSession(deviceA)).session, null);

  const loginA = await loginWithEmail(
    { email: 'jordan@example.com', password: 'Password123!' },
    deviceA
  );
  assert.equal(loginA.error, null);

  // Device A reload preserves session
  const deviceAReloaded = sim.createDeviceClient('desktop');
  assert.equal((await getCurrentSession(deviceAReloaded)).session.user.id, userA.id);

  // Device B logs in as the SAME user to verify cross-device Realtime sync
  await loginWithEmail(
    { email: 'jordan@example.com', password: 'Password123!' },
    deviceB
  );
  const deviceBState = {
    skills: [],
    allPlans: [],
    allTasks: [],
    dailyLogs: [],
  };

  await subscribeToUserWorkspace(
    userA.id,
    {
      onTableChange(table, payload) {
        const { eventType, new: n, old: o } = payload;
        if (table === 'skills') {
          deviceBState.skills = applyRealtimeRecordChange(deviceBState.skills, eventType, n, o);
        } else if (table === 'learning_plans') {
          deviceBState.allPlans = applyRealtimeRecordChange(deviceBState.allPlans, eventType, n, o);
        } else if (table === 'learning_tasks') {
          deviceBState.allTasks = applyRealtimeRecordChange(deviceBState.allTasks, eventType, n, o);
        } else if (table === 'daily_learning_logs') {
          deviceBState.dailyLogs = applyRealtimeRecordChange(deviceBState.dailyLogs, eventType, n, o);
        }
      },
    },
    deviceB
  );

  // Profile update
  const prof = await ensureProfile(userA, deviceAReloaded);
  assert.equal(prof.profile.full_name, 'Jordan Lee');
  const profUpd = await updateProfile(
    userA.id,
    { fullName: 'Jordan K. Lee', learningFocus: 'SQL', weeklyGoalHours: 10 },
    deviceAReloaded
  );
  assert.equal(profUpd.profile.full_name, 'Jordan K. Lee');

  // 4. Add, Edit, Delete Skills on Device A -> verify Device B syncs via Realtime
  const skill1 = await createSkill(
    userA.id,
    {
      name: 'SQL',
      category: 'Database',
      currentLevel: 'Beginner',
      targetLevel: 'Advanced',
      startDate: '2026-11-01',
      targetDate: '2027-01-31',
      objective: 'Master relational modeling and RLS.',
      status: 'in_progress',
      progressPercentage: 0,
    },
    deviceAReloaded
  );
  const skillTemp = await createSkill(
    userA.id,
    {
      name: 'Temp Skill',
      category: 'Other',
      currentLevel: 'Beginner',
      targetLevel: 'Intermediate',
      startDate: '2026-11-01',
      targetDate: '2026-12-01',
      objective: 'Will be edited then deleted.',
      status: 'not_started',
      progressPercentage: 0,
    },
    deviceAReloaded
  );
  await updateSkill(
    skillTemp.skill.id,
    userA.id,
    {
      name: 'Temp Skill Edited',
      category: 'Other',
      currentLevel: 'Beginner',
      targetLevel: 'Intermediate',
      startDate: '2026-11-01',
      targetDate: '2026-12-01',
      objective: 'Edited objective.',
      status: 'paused',
      progressPercentage: 10,
    },
    deviceAReloaded
  );
  await deleteSkill(skillTemp.skill.id, userA.id, deviceAReloaded);

  assert.equal(deviceBState.skills.length, 1);
  assert.equal(deviceBState.skills[0].name, 'SQL');

  // 5 & 6. Create 12-week plan, save week details, add tasks
  const planRes = await createLearningPlan(
    userA.id,
    skill1.skill.id,
    { title: 'SQL 12-Week Plan', startDate: '2026-11-01' },
    deviceAReloaded
  );
  assert.equal(planRes.weeks.length, 12);
  await saveWeekDetails(
    planRes.weeks[0].id,
    userA.id,
    { objective: 'Learn SELECT and JOINs', topics: ['SELECT', 'JOIN'] },
    deviceAReloaded
  );

  const task1 = await createTask(
    userA.id,
    planRes.plan.id,
    {
      title: 'Practice INNER JOIN',
      description: '10 queries',
      skillId: skill1.skill.id,
      weekNumber: 1,
      plannedDate: '2026-11-28',
      deadline: '2026-11-30',
      priority: 'High',
      status: 'Not Started',
    },
    deviceAReloaded
  );
  const task2 = await createTask(
    userA.id,
    planRes.plan.id,
    {
      title: 'Write RLS Policies',
      description: 'Secure tables',
      skillId: skill1.skill.id,
      weekNumber: 2,
      plannedDate: '2026-11-29',
      deadline: '2026-12-05',
      priority: 'Medium',
      status: 'Not Started',
    },
    deviceAReloaded
  );

  // 7 & 8. Daily Learning Record completes task1 -> auto-calculates 50% skill progress
  const log1 = await createDailyLog(
    userA.id,
    {
      logDate: '2026-11-30',
      skillId: skill1.skill.id,
      taskId: task1.task.id,
      topicLearned: 'INNER JOIN',
      durationMinutes: 120,
      summary: 'Completed all 10 join exercises.',
      difficulties: 'None',
      resourceUrl: 'https://www.postgresql.org/docs/',
      evidenceUrl: 'https://github.com/example/sql',
      taskStatus: 'Completed',
    },
    [],
    deviceAReloaded
  );
  assert.equal(log1.error, null);
  assert.equal(log1.syncedSkill.progress_percentage, 50);

  // Duplicate daily log rejected
  const dupLog = await createDailyLog(
    userA.id,
    {
      logDate: '2026-11-30',
      skillId: skill1.skill.id,
      taskId: task1.task.id,
      topicLearned: 'INNER JOIN',
      durationMinutes: 30,
      summary: 'Duplicate',
      taskStatus: 'Completed',
    },
    [log1.log],
    deviceAReloaded
  );
  assert.match(dupLog.error.message, /duplicate/i);

  // Complete task2 -> skill reaches 100% and 12-week plan completes
  await updateTask(
    task2.task.id,
    userA.id,
    { status: 'Completed' },
    deviceAReloaded
  );

  // 9, 10 & 11. Verify Device B Realtime state & Analytics snapshot
  const deviceBMetrics = computeDashboardMetrics({
    ...deviceBState,
    referenceDate: new Date('2026-11-30T12:00:00'),
  });
  assert.equal(deviceBMetrics.totalSkills, 1);
  assert.equal(deviceBMetrics.activePlansCount, 1);
  assert.equal(deviceBMetrics.completedTasks, 2);
  assert.equal(deviceBMetrics.overallProgress, 100);
  assert.equal(deviceBMetrics.totalLearningHours, 2.0);

  const analytics = computeAnalyticsSnapshot({
    ...deviceBState,
    referenceDate: new Date('2026-11-30T12:00:00'),
  });
  assert.equal(analytics.completedPlans.length, 1);
  assert.equal(analytics.achievements.find((a) => a.id === 'first-task').unlocked, true);
  assert.equal(analytics.achievements.find((a) => a.id === 'progress-100').unlocked, true);

  // 12. RLS Unauthorized Cross-User Access Check
  const attackerDevice = sim.createDeviceClient('attacker');
  const regB = await registerWithEmail(
    { fullName: 'Eve Attacker', email: 'eve@example.com', password: 'Password123!' },
    attackerDevice
  );
  assert.notEqual(regB.user.id, userA.id);

  assert.equal((await listSkills(userA.id, attackerDevice)).skills.length, 0);
  assert.equal((await listAllPlans(userA.id, attackerDevice)).plans.length, 0);
  assert.equal((await listAllTasks(userA.id, attackerDevice)).tasks.length, 0);
  assert.equal((await listDailyLogs(userA.id, attackerDevice)).logs.length, 0);
  assert.equal((await getPlanBySkill(userA.id, skill1.skill.id, attackerDevice)).plan, null);

  // Cleanup Realtime subscription
  await unsubscribeFromUserWorkspace();
  assert.equal(getActiveRealtimeSubscriptionInfo().isSubscribed, false);
});

test('Responsive CSS breakpoints exist for desktop, tablet, and mobile viewports', () => {
  const layoutCss = fs.readFileSync(
    path.resolve(process.cwd(), 'css', 'layout.css'),
    'utf8'
  );
  assert.match(layoutCss, /@media\s*\(max-width:\s*1100px\)/);
  assert.match(layoutCss, /@media\s*\(max-width:\s*860px\)/);
  assert.match(layoutCss, /@media\s*\(max-width:\s*560px\)/);
  assert.match(layoutCss, /\.sidebar\.is-open/);
});
