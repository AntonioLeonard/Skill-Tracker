import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ROLES,
  resolveAuthRedirect,
} from '../js/modules/authGuard.js';
import {
  buildCompletedTasksList,
  buildDailyMonitoringFeed,
  buildDailyTimeBreakdown,
  buildLoginHistoryRows,
  buildMonthlyReports,
  buildOverallProgressBreakdown,
  buildProfessorAccessHistory,
  buildProfessorPlansBreakdown,
  buildWeeklyReports,
  computeAdminOverviewMetrics,
  computeLearningHoursCharts,
  computeProfessorOverviewMetrics,
  filterAuditEvents,
  filterLearningHistoryRecords,
} from '../js/modules/monitoringMetrics.js';
import {
  loginProfessorWithCode,
  loginSuperAdmin,
  logoutProfessorSession,
  logoutSuperAdminSession,
  recordAuthAuditEvent,
  resolveAuthenticatedRole,
  setStoredProfessorToken,
  setStoredSuperAdminToken,
  verifyProfessorSession,
  verifySuperAdminSession,
} from '../js/services/roleAuthService.js';
import {
  fetchAdminSnapshot,
  formatAdminErrorMessage,
} from '../js/services/adminService.js';
import { fetchProfessorMonitoringSnapshot } from '../js/services/professorService.js';
import * as professorServiceModule from '../js/services/professorService.js';
import {
  getActiveRealtimeSubscriptionInfo,
  notifyMonitoringSync,
  subscribeToProfessorMonitoring,
  subscribeToSuperAdminMonitoring,
  unsubscribeFromMonitoringChannels,
} from '../js/services/realtimeService.js';

function createMemorySessionStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

test('Role resolution and strict route isolation across Learner, Professor, and Super Admin', () => {
  assert.equal(resolveAuthenticatedRole({ role: 'learner' }), ROLES.LEARNER);
  assert.equal(resolveAuthenticatedRole({ role: 'super_admin' }), ROLES.SUPER_ADMIN);
  assert.equal(resolveAuthenticatedRole({ role: 'professor' }), ROLES.PROFESSOR);
  assert.equal(resolveAuthenticatedRole({ role: 'unknown_tampered' }), ROLES.LEARNER);
  assert.equal(resolveAuthenticatedRole(null), ROLES.LEARNER);

  assert.equal(resolveAuthRedirect('/', false), '/login');
  assert.equal(resolveAuthRedirect('/admin', false), '/login');
  assert.equal(resolveAuthRedirect('/professor', false), '/login');
  assert.equal(resolveAuthRedirect('/professor-login', false), null);

  // Learner cannot access /admin or /professor
  assert.equal(resolveAuthRedirect('/', true, false, ROLES.LEARNER), null);
  assert.equal(resolveAuthRedirect('/skills', true, false, ROLES.LEARNER), null);
  assert.equal(resolveAuthRedirect('/admin', true, false, ROLES.LEARNER), '/');
  assert.equal(resolveAuthRedirect('/admin/users', true, false, ROLES.LEARNER), '/');
  assert.equal(resolveAuthRedirect('/professor', true, false, ROLES.LEARNER), '/');
  assert.equal(resolveAuthRedirect('/professor/daily', true, false, ROLES.LEARNER), '/');

  // Professor cannot access /admin or learner CRUD routes
  assert.equal(resolveAuthRedirect('/professor', true, false, ROLES.PROFESSOR), null);
  assert.equal(resolveAuthRedirect('/professor/plans', true, false, ROLES.PROFESSOR), null);
  assert.equal(resolveAuthRedirect('/admin', true, false, ROLES.PROFESSOR), '/professor');
  assert.equal(resolveAuthRedirect('/', true, false, ROLES.PROFESSOR), '/professor');
  assert.equal(resolveAuthRedirect('/skills', true, false, ROLES.PROFESSOR), '/professor');

  // Super Admin opens '/admin*' and is isolated from learner/professor routes
  assert.equal(resolveAuthRedirect('/admin', true, false, ROLES.SUPER_ADMIN), null);
  assert.equal(resolveAuthRedirect('/admin/logins', true, false, ROLES.SUPER_ADMIN), null);
  assert.equal(resolveAuthRedirect('/login', true, false, ROLES.SUPER_ADMIN), '/admin');
  assert.equal(resolveAuthRedirect('/', true, false, ROLES.SUPER_ADMIN), '/admin');
  assert.equal(resolveAuthRedirect('/professor', true, false, ROLES.SUPER_ADMIN), '/admin');
});

test('Password-only Super Admin authentication, verification, unauthorized rejection & zero hardcoded secrets', async () => {
  globalThis.sessionStorage = createMemorySessionStorage();
  const activeAdminTokens = new Map();

  const mockAdminFetch = async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');

    if (url.endsWith('/super-admin-login')) {
      if (body.action === 'login') {
        // Must require password only — never email or username
        assert.equal('email' in body, false);
        assert.equal('username' in body, false);
        if (body.password !== 'server-secret-owner-pw') {
          return {
            ok: false,
            status: 401,
            async json() {
              return { error: 'Incorrect Super Admin password.' };
            },
          };
        }
        const token = 'admin-opaque-token-xyz';
        activeAdminTokens.set(token, { revoked: false });
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              token,
              expiresAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
              role: 'super_admin',
              displayName: 'Super Admin',
              loginHistoryId: 'lh-adm-1',
            };
          },
        };
      }

      if (body.action === 'verify') {
        const rec = activeAdminTokens.get(body.token);
        if (!rec || rec.revoked) {
          return { ok: false, status: 401, async json() { return { valid: false }; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              valid: true,
              role: 'super_admin',
              displayName: 'Super Admin',
              expiresAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
            };
          },
        };
      }

      if (body.action === 'logout') {
        const rec = activeAdminTokens.get(body.token);
        if (rec) rec.revoked = true;
        return { ok: true, status: 200, async json() { return { success: true }; } };
      }
    }

    if (url.endsWith('/admin-actions')) {
      const token = opts.headers['x-admin-token'];
      const rec = activeAdminTokens.get(token);
      if (!rec || rec.revoked) {
        return { ok: false, status: 401, async json() { return { error: 'Unauthorized.' }; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            profiles: [{ id: 'l1', full_name: 'Learner One', role: 'learner' }],
            loginHistory: [],
            auditEvents: [],
            monitoringSettings: { id: 1, target_learner_id: 'l1' },
            skills: [],
            plans: [],
            weeks: [],
            tasks: [],
            dailyLogs: [],
          };
        },
      };
    }

    return { ok: false, status: 404, async json() { return {}; } };
  };

  // Wrong password rejected
  const badRes = await loginSuperAdmin('wrong-pass', mockAdminFetch);
  assert.ok(badRes.error);
  assert.equal(badRes.adminSession, null);

  // Correct password succeeds
  const okRes = await loginSuperAdmin('server-secret-owner-pw', mockAdminFetch);
  assert.equal(okRes.error, null);
  assert.equal(okRes.adminSession.role, 'super_admin');
  assert.equal(okRes.adminSession.token, 'admin-opaque-token-xyz');

  // Verify on reload succeeds
  const verified = await verifySuperAdminSession(mockAdminFetch);
  assert.ok(verified);
  assert.equal(verified.role, 'super_admin');

  // Tampered client token is rejected by server verification & admin API
  setStoredSuperAdminToken('forged-admin-token');
  assert.equal(await verifySuperAdminSession(mockAdminFetch), null);

  const unauthSnap = await fetchAdminSnapshot({
    adminToken: 'forged-admin-token',
    fetchImpl: mockAdminFetch,
  });
  assert.ok(unauthSnap.error);
  assert.equal(unauthSnap.snapshot, null);

  // Valid token fetches admin snapshot
  setStoredSuperAdminToken(okRes.adminSession.token);
  const authSnap = await fetchAdminSnapshot({
    adminToken: okRes.adminSession.token,
    fetchImpl: mockAdminFetch,
  });
  assert.equal(authSnap.error, null);
  assert.equal(authSnap.snapshot.profiles.length, 1);

  // Logout revokes token
  await logoutSuperAdminSession(mockAdminFetch);
  assert.equal(await verifySuperAdminSession(mockAdminFetch), null);

  // Error sanitizer hides raw PostgreSQL errors and migration 009 keeps RLS enabled & anon blocked
  const friendlyPermErr = formatAdminErrorMessage(
    new Error('Database query failed: permission denied for table profiles')
  );
  assert.doesNotMatch(friendlyPermErr, /permission denied for table profiles/i);
  assert.match(friendlyPermErr, /009_fix_super_admin_permissions\.sql/);

  const noTokenRes = await fetchAdminSnapshot({});
  assert.equal(noTokenRes.snapshot, null);
  assert.match(noTokenRes.error.message, /authentication is required/i);

  const migration009 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase', 'migrations', '009_fix_super_admin_permissions.sql'),
    'utf8'
  );
  assert.match(migration009, /alter table if exists public\.profiles enable row level security/i);
  assert.match(migration009, /revoke all privileges on table public\.profiles from anon/i);
  assert.match(migration009, /grant all privileges on table public\.profiles to service_role/i);

  // Security check: index.html has hidden 3-click panel (password only) and zero hardcoded secrets
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.match(indexHtml, /id="login-heading"[^>]*>Sign In</);
  assert.match(indexHtml, /id="super-admin-login-panel"/);
  assert.match(indexHtml, /id="admin-password-input"/);
  assert.match(indexHtml, /id="admin-unlock-btn"[^>]*>\s*Unlock Dashboard\s*</);
  assert.match(indexHtml, /id="admin-back-btn"[^>]*>\s*Back to Normal Login\s*</);
  assert.doesNotMatch(indexHtml, /dec 16 1941/i);
  assert.doesNotMatch(indexHtml, /PROFESSOR_ACCESS_CODE/);
  assert.doesNotMatch(indexHtml, /SUPER_ADMIN_PASSWORD/);
});

test('Professor shared-code session lifecycle with arbitrary email/address, server verification & read-only enforcement', async () => {
  globalThis.sessionStorage = createMemorySessionStorage();
  const activeTokens = new Map();
  const auditTrail = [];

  const mockEdgeFetch = async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');

    if (url.endsWith('/professor-auth')) {
      if (body.action === 'login') {
        if (body.accessCode !== 'SERVER-SECRET-2026') {
          return { ok: false, status: 401, async json() { return { error: 'Invalid professor access code.' }; } };
        }
        const token = 'prof-opaque-token-123';
        const label = body.emailOrAddress || body.displayName;
        activeTokens.set(token, { displayName: label, revoked: false });
        auditTrail.push({ event_type: 'auth.login.success', actor_role: 'professor', identity_verified: false });
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              token,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              displayName: label,
              enteredEmail: label,
              role: 'professor',
              identityVerified: false,
              loginHistoryId: 'lh-prof-1',
            };
          },
        };
      }

      if (body.action === 'verify') {
        const rec = activeTokens.get(body.token);
        if (!rec || rec.revoked) {
          return { ok: false, status: 401, async json() { return { valid: false, error: 'Session revoked' }; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              valid: true,
              displayName: rec.displayName,
              enteredEmail: rec.displayName,
              identityVerified: false,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            };
          },
        };
      }

      if (body.action === 'logout') {
        const rec = activeTokens.get(body.token);
        if (rec) rec.revoked = true;
        auditTrail.push({ event_type: 'auth.logout', actor_role: 'professor' });
        return { ok: true, status: 200, async json() { return { success: true }; } };
      }
    }

    if (url.endsWith('/professor-monitor')) {
      if (body.action && body.action !== 'snapshot') {
        return { ok: false, status: 403, async json() { return { error: 'Read-only access.' }; } };
      }
      const token = opts.headers['x-professor-token'];
      const rec = activeTokens.get(token);
      if (!rec || rec.revoked) {
        return { ok: false, status: 401, async json() { return { error: 'Unauthorized' }; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            learners: [
              { id: 'l1', full_name: 'Alex Learner', email: 'alex@example.com' },
              { id: 'l2', full_name: 'Jamie Learner', email: 'jamie@example.com' },
            ],
            learner: { id: 'l1', full_name: 'Alex Learner' },
            skills: [{ id: 's1', user_id: 'l1', name: 'SQL', category: 'Database', current_level: 'Beginner', target_level: 'Advanced', status: 'in_progress', progress_percentage: 50, created_at: '2026-11-01T10:00:00Z' }],
            plans: [{ id: 'p1', user_id: 'l1', skill_id: 's1', title: 'SQL 12-Week Plan', start_date: '2026-11-01', target_date: '2027-01-23', objective: 'Master SQL', created_at: '2026-11-01T11:00:00Z' }],
            weeks: [{ id: 'w1', plan_id: 'p1', user_id: 'l1', week_number: 1, title: 'Joins', objective: 'Learn INNER & LEFT joins', topics: ['JOIN'] }],
            tasks: [
              { id: 't1', plan_id: 'p1', user_id: 'l1', skill_id: 's1', week_number: 1, title: 'Practice JOINs', deadline: '2026-11-07', priority: 'High', status: 'Completed', updated_at: '2026-11-30T09:00:00Z' },
              { id: 't2', plan_id: 'p1', user_id: 'l1', skill_id: 's1', week_number: 2, title: 'Write RLS', deadline: '2026-11-14', priority: 'Medium', status: 'Not Started', created_at: '2026-11-02T09:00:00Z' },
            ],
            dailyLogs: [
              { id: 'd1', user_id: 'l1', skill_id: 's1', task_id: 't1', log_date: '2026-11-30', topic_learned: 'INNER JOIN', duration_minutes: 90, summary: 'Practiced joins', difficulties: '', resource_url: 'https://postgresql.org', evidence_url: 'https://github.com/example/sql', task_status: 'Completed' },
            ],
            activities: [{ id: 'e1', event_type: 'task.completed', event_description: 'Task marked completed', created_at: '2026-11-30T10:00:00Z' }],
          };
        },
      };
    }

    return { ok: false, status: 404, async json() { return {}; } };
  };

  // Invalid code rejected
  const badProf = await loginProfessorWithCode(
    { emailOrAddress: 'prof@uni.edu', accessCode: 'WRONG' },
    mockEdgeFetch
  );
  assert.ok(badProf.error);

  // Arbitrary email/address without registration succeeds with valid code
  const goodProf = await loginProfessorWithCode(
    { emailOrAddress: 'arbitrary.visitor@college.edu', accessCode: 'SERVER-SECRET-2026' },
    mockEdgeFetch
  );
  assert.equal(goodProf.error, null);
  assert.equal(goodProf.professorSession.role, 'professor');
  assert.equal(goodProf.professorSession.enteredEmail, 'arbitrary.visitor@college.edu');
  assert.equal(goodProf.professorSession.identityVerified, false);

  // Verify on page reload
  const verified = await verifyProfessorSession(mockEdgeFetch);
  assert.ok(verified);
  assert.equal(verified.enteredEmail, 'arbitrary.visitor@college.edu');

  // Tampered client token rejected
  setStoredProfessorToken('forged-client-token');
  const forgedCheck = await verifyProfessorSession(mockEdgeFetch);
  assert.equal(forgedCheck, null);

  // Restore valid token and fetch read-only monitoring snapshot
  setStoredProfessorToken(goodProf.professorSession.token);
  const { snapshot, error } = await fetchProfessorMonitoringSnapshot({
    professorToken: goodProf.professorSession.token,
    fetchImpl: mockEdgeFetch,
  });
  assert.equal(error, null);
  assert.equal(snapshot.skills.length, 1);
  assert.equal(snapshot.learners.length, 2);
  assert.equal(snapshot.learners[1].id, 'l2');

  const profMetrics = computeProfessorOverviewMetrics(snapshot);
  assert.equal(profMetrics.totalSkills, 1);
  assert.equal(profMetrics.totalPlans, 1);
  assert.equal(profMetrics.completedWeeks, 1);
  assert.equal(profMetrics.pendingWeeks, 11);
  assert.equal(profMetrics.completedTasks, 1);
  assert.equal(profMetrics.pendingTasks, 1);
  assert.equal(profMetrics.totalLearningHours, 1.5);
  assert.equal(profMetrics.overallProgress, 50);

  const completedTasks = buildCompletedTasksList(snapshot);
  assert.equal(completedTasks.length, 1);
  assert.equal(completedTasks[0].title, 'Practice JOINs');
  assert.equal(completedTasks[0].skillName, 'SQL');

  const dailyTime = buildDailyTimeBreakdown(snapshot.dailyLogs);
  assert.equal(dailyTime.length, 1);
  assert.equal(dailyTime[0].totalHours, 1.5);
  assert.equal(dailyTime[0].sessionsCount, 1);

  const overallBreakdown = buildOverallProgressBreakdown(snapshot);
  assert.equal(overallBreakdown.skillProgress[0].progressPercentage, 50);
  assert.equal(overallBreakdown.planProgress[0].overallProgress, 50);
  assert.equal(overallBreakdown.taskCompletionPercentage, 50);

  const historyFiltered = filterLearningHistoryRecords(snapshot, {
    search: 'JOIN',
    week: '1',
    activityType: 'daily_session',
  });
  assert.equal(historyFiltered.length, 1);
  assert.equal(historyFiltered[0].title, 'INNER JOIN');

  const plansBreakdown = buildProfessorPlansBreakdown(snapshot);
  assert.equal(plansBreakdown[0].weeks.length, 12);
  assert.equal(plansBreakdown[0].weeks[0].status, 'Completed');

  const dailyFeed = buildDailyMonitoringFeed(snapshot);
  assert.equal(dailyFeed[0].skillName, 'SQL');
  assert.deepEqual(dailyFeed[0].completedTasksOnDay, ['Practice JOINs']);

  const weeklyReport = buildWeeklyReports(snapshot);
  assert.equal(weeklyReport[0].learningHours, 1.5);
  assert.equal(weeklyReport[0].tasksCompleted, 1);

  const charts = computeLearningHoursCharts(
    snapshot.dailyLogs,
    new Date('2026-11-30T12:00:00')
  );
  assert.equal(charts.totalHours, 1.5);

  // Professor service exposes NO write functions, and SQL migration blocks professor writes
  assert.deepEqual(Object.keys(professorServiceModule), [
    'fetchProfessorMonitoringSnapshot',
  ]);
  const migration007 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase', 'migrations', '007_three_role_rbac_audit.sql'),
    'utf8'
  );
  assert.match(migration007, /not public\.is_professor\(\)/);
  assert.match(migration007, /protect_profile_privileged_columns/);

  await logoutProfessorSession(mockEdgeFetch);
  const afterLogout = await verifyProfessorSession(mockEdgeFetch);
  assert.equal(afterLogout, null);
  assert.equal(auditTrail.some((e) => e.event_type === 'auth.logout'), true);
});

test('Super Admin overview, Professor Access History, Login History status, Monthly Reports & Realtime monitoring', async () => {
  const loginHistory = [
    {
      id: 'h1',
      display_name: 'Alex Learner',
      email: 'alex@example.com',
      role: 'learner',
      identity_verified: true,
      login_at: '2026-11-30T08:00:00Z',
      logout_at: '2026-11-30T09:15:00Z',
    },
    {
      id: 'h2',
      display_name: 'prof.smith@uni.edu',
      email: 'prof.smith@uni.edu',
      role: 'professor',
      identity_verified: false,
      login_at: '2026-11-30T10:00:00Z',
      logout_at: null,
      expires_at: '2026-11-30T14:00:00Z',
    },
  ];

  const adminOverview = computeAdminOverviewMetrics({
    profiles: [
      { id: 'l1', role: 'learner' },
      { id: 'l2', role: 'learner' },
    ],
    loginHistory,
    plans: [{ id: 'pl1' }],
    tasks: [
      { id: 't1', status: 'Completed', updated_at: '2026-11-30T12:00:00Z' },
      { id: 't2', status: 'In Progress', deadline: '2026-11-30' },
    ],
    dailyLogs: [{ log_date: '2026-11-30', duration_minutes: 120 }],
  });

  assert.equal(adminOverview.totalRegisteredUsers, 2);
  assert.equal(adminOverview.totalLearners, 2);
  assert.equal(adminOverview.totalProfessorAccessSessions, 1);
  assert.equal(adminOverview.totalSuccessfulLogins, 2);
  assert.equal(adminOverview.totalPlansCreated, 1);
  assert.equal(adminOverview.totalCompletedTasks, 1);
  assert.equal(adminOverview.totalLearningHours, 2.0);
  assert.equal(adminOverview.overallProgress, 50);

  const enrichedHistory = buildLoginHistoryRows(
    loginHistory,
    new Date('2026-11-30T11:00:00Z').getTime()
  );
  assert.equal(enrichedHistory[0].sessionStatus, 'Signed Out');
  assert.equal(enrichedHistory[0].sessionDuration, '1h 15m');
  assert.equal(enrichedHistory[1].sessionStatus, 'Active');

  const profHistory = buildProfessorAccessHistory(
    loginHistory,
    new Date('2026-11-30T15:00:00Z').getTime()
  );
  assert.equal(profHistory.length, 1);
  assert.equal(profHistory[0].enteredLabel, 'prof.smith@uni.edu');
  assert.equal(profHistory[0].isVerifiedIdentity, false);
  assert.equal(profHistory[0].sessionStatus, 'Expired');

  const monthlyReports = buildMonthlyReports({
    tasks: [
      { id: 't1', status: 'Completed', updated_at: '2026-11-30T12:00:00Z' },
      { id: 't2', status: 'In Progress', deadline: '2026-11-30' },
    ],
    dailyLogs: [{ log_date: '2026-11-30', duration_minutes: 120 }],
    monthsCount: 3,
    referenceDate: new Date('2026-11-30T12:00:00Z'),
  });
  const nov = monthlyReports.find((r) => r.monthKey === '2026-11');
  assert.equal(nov.learningHours, 2.0);
  assert.equal(nov.learningSessions, 1);
  assert.equal(nov.completedTasks, 1);
  assert.equal(nov.monthlyProgress, 50);

  const events = [
    { id: '1', actor_user_id: 'l1', actor_role: 'learner', event_type: 'skill.created', created_at: '2026-11-30T09:00:00Z' },
    { id: '2', actor_user_id: null, actor_role: 'professor', event_type: 'auth.login.success', created_at: '2026-11-30T10:00:00Z' },
    { id: '3', actor_user_id: 'l2', actor_role: 'learner', event_type: 'task.completed', created_at: '2026-11-29T11:00:00Z' },
  ];

  assert.equal(filterAuditEvents(events, { date: '2026-11-30' }).length, 2);
  assert.equal(filterAuditEvents(events, { eventType: 'task.completed' }).length, 1);
  assert.equal(filterAuditEvents(events, { userId: 'professor_shared' }).length, 1);

  // Realtime monitoring subscribe + broadcast ping + cleanup
  const listeners = [];
  const mockRealtimeClient = {
    channel(name) {
      const ch = {
        name,
        on(type, filter, cb) {
          listeners.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb) {
          cb?.('SUBSCRIBED');
          return ch;
        },
        async send(msg) {
          for (const l of listeners) {
            if (l.type === 'broadcast' && l.filter.event === msg.event) {
              l.cb(msg);
            }
          }
        },
      };
      return ch;
    },
    async removeChannel() {},
  };

  let profUpdates = 0;
  await subscribeToProfessorMonitoring(
    { onUpdate: () => { profUpdates += 1; } },
    mockRealtimeClient
  );
  assert.equal(getActiveRealtimeSubscriptionInfo().isMonitoringSubscribed, true);

  await notifyMonitoringSync('skills', mockRealtimeClient);
  assert.equal(profUpdates, 1);

  await subscribeToSuperAdminMonitoring({ onTableChange: () => {} }, mockRealtimeClient);
  assert.equal(getActiveRealtimeSubscriptionInfo().isAdminSubscribed, true);

  await unsubscribeFromMonitoringChannels();
  assert.equal(getActiveRealtimeSubscriptionInfo().isMonitoringSubscribed, false);
  assert.equal(getActiveRealtimeSubscriptionInfo().isAdminSubscribed, false);

  let capturedAuthLog = null;
  await recordAuthAuditEvent(
    { eventType: 'auth.login.success', accessToken: 'jwt-1' },
    async (_url, opts) => {
      capturedAuthLog = JSON.parse(opts.body);
      return { ok: true, status: 200, async json() { return { logged: true, loginHistoryId: 'lh-99' }; } };
    }
  );
  assert.equal(capturedAuthLog.eventType, 'auth.login.success');
});

test('Professor monitoring uses Edge Function exclusively without browser DB fallback and maps 401/403/500 errors cleanly', async () => {
  const serviceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'js', 'services', 'professorService.js'),
    'utf8'
  );
  assert.doesNotMatch(serviceSource, /getSupabaseClient/);
  assert.doesNotMatch(serviceSource, /clientOverride/);
  assert.doesNotMatch(serviceSource, /\.from\(/);

  // Missing tokens fail immediately without any network or browser DB call
  let fetchCalled = false;
  const noTokenRes = await fetchProfessorMonitoringSnapshot({
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error('Should not be called');
    },
  });
  assert.equal(fetchCalled, false);
  assert.equal(noTokenRes.snapshot, null);
  assert.equal(noTokenRes.error.status, 401);
  assert.match(noTokenRes.error.message, /invalid or missing/i);

  // Expired professor token -> 401 explaining session is invalid or expired
  const expiredRes = await fetchProfessorMonitoringSnapshot({
    professorToken: 'expired-prof-token',
    fetchImpl: async (url, opts) => {
      assert.ok(url.endsWith('/professor-monitor'));
      assert.equal(opts.headers['x-professor-token'], 'expired-prof-token');
      return {
        ok: false,
        status: 401,
        async json() {
          return { error: 'Professor session has expired. Please sign in again.' };
        },
      };
    },
  });
  assert.equal(expiredRes.snapshot, null);
  assert.equal(expiredRes.error.status, 401);
  assert.match(expiredRes.error.message, /invalid or has expired/i);

  // Invalid professor token -> 401 explaining session is invalid or expired
  const invalidRes = await fetchProfessorMonitoringSnapshot({
    professorToken: 'invalid-prof-token',
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      async json() {
        return { error: 'Unauthorized professor monitoring session.' };
      },
    }),
  });
  assert.equal(invalidRes.snapshot, null);
  assert.equal(invalidRes.error.status, 401);
  assert.match(invalidRes.error.message, /invalid or expired/i);

  // Individual professor Supabase Auth session works via Edge Function Authorization header
  const authProfRes = await fetchProfessorMonitoringSnapshot({
    accessToken: 'prof-supabase-jwt',
    fetchImpl: async (url, opts) => {
      assert.ok(url.endsWith('/professor-monitor'));
      assert.equal(opts.headers.Authorization, 'Bearer prof-supabase-jwt');
      assert.equal(opts.headers['x-professor-token'], undefined);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            learner: { id: 'l1', full_name: 'Learner One' },
            skills: [],
            plans: [],
            weeks: [],
            tasks: [],
            dailyLogs: [],
            activities: [],
          };
        },
      };
    },
  });
  assert.equal(authProfRes.error, null);
  assert.equal(authProfRes.snapshot.learner.id, 'l1');

  // 403 unauthorized error (e.g., learner JWT or forbidden action) never falls back to browser DB
  const forbiddenRes = await fetchProfessorMonitoringSnapshot({
    accessToken: 'learner-supabase-jwt',
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      async json() {
        return { error: 'Professor authorization is required to access monitoring data.' };
      },
    }),
  });
  assert.equal(forbiddenRes.snapshot, null);
  assert.equal(forbiddenRes.error.status, 403);
  assert.match(forbiddenRes.error.message, /not authorized/i);

  // 500 server/database error returns suitable server/database message
  const serverErrRes = await fetchProfessorMonitoringSnapshot({
    professorToken: 'valid-prof-token',
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      async json() {
        return { error: 'Unable to retrieve monitoring records from the database.' };
      },
    }),
  });
  assert.equal(serverErrRes.snapshot, null);
  assert.equal(serverErrRes.error.status, 500);
  assert.match(serverErrRes.error.message, /server\/database error/i);

  // Backend professor-monitor Edge Function checks monitoring_settings and audit_events errors
  const monitorFnSource = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase', 'functions', 'professor-monitor', 'index.ts'),
    'utf8'
  );
  assert.match(monitorFnSource, /resolveWorkingServiceClient/);
  assert.match(monitorFnSource, /monitoring_settings/);
  assert.match(monitorFnSource, /configuredLearnerId/);
  assert.match(monitorFnSource, /selectedLearner/);
  assert.match(monitorFnSource, /eventsRes\.error/);
  assert.match(monitorFnSource, /dbError/);
});

test('Super Admin and Professor error codes, broadcast-only realtime mode, and backend DB guards behave reliably', async () => {
  // Admin error code mapping & preservation
  const adminPermErr = await fetchAdminSnapshot({
    adminToken: 'admin-tok',
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      async json() {
        return {
          error: 'Administrative data access is missing server database permissions.',
          code: 'ADMIN_DB_PERMISSION_DENIED',
        };
      },
    }),
  });
  assert.equal(adminPermErr.snapshot, null);
  assert.match(adminPermErr.error.message, /009_fix_super_admin_permissions\.sql/);

  const adminKeyErr = await fetchAdminSnapshot({
    adminToken: 'admin-tok',
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      async json() {
        return {
          error: 'Edge Function server API key is invalid.',
          code: 'ADMIN_SERVICE_KEY_INVALID',
        };
      },
    }),
  });
  assert.match(adminKeyErr.error.message, /SB_SECRET_KEY/);

  // Professor error code mapping
  const profKeyErr = await fetchProfessorMonitoringSnapshot({
    professorToken: 'prof-tok',
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      async json() {
        return {
          error: 'Edge Function server API key is invalid.',
          code: 'PROFESSOR_SERVICE_KEY_INVALID',
        };
      },
    }),
  });
  assert.equal(profKeyErr.error.status, 500);
  assert.match(profKeyErr.error.message, /SB_SECRET_KEY/);

  const profSchemaErr = await fetchProfessorMonitoringSnapshot({
    professorToken: 'prof-tok',
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      async json() {
        return {
          error: 'Tables missing',
          code: 'PROFESSOR_DB_SCHEMA_MISSING',
        };
      },
    }),
  });
  assert.match(profSchemaErr.error.message, /migrations 007/i);

  // Realtime broadcast-only mode avoids attaching anon postgres_changes bindings
  const boundEvents = [];
  const mockRtClient = {
    channel() {
      const ch = {
        on(type, filter, cb) {
          boundEvents.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb) {
          cb?.('SUBSCRIBED');
          return ch;
        },
      };
      return ch;
    },
    async removeChannel() {},
  };

  await subscribeToProfessorMonitoring(
    { includePostgresChanges: false, onUpdate: () => {} },
    mockRtClient
  );
  assert.equal(boundEvents.some((e) => e.type === 'postgres_changes'), false);
  assert.equal(boundEvents.some((e) => e.type === 'broadcast'), true);

  boundEvents.length = 0;
  await subscribeToSuperAdminMonitoring(
    { includePostgresChanges: false, onTableChange: () => {} },
    mockRtClient
  );
  assert.equal(boundEvents.some((e) => e.type === 'postgres_changes'), false);
  assert.equal(boundEvents.some((e) => e.type === 'broadcast'), true);
  await unsubscribeFromMonitoringChannels();

  // Backend admin-actions checks upsertErr, settingsRes.error, and auth dbError
  const adminFnSource = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase', 'functions', 'admin-actions', 'index.ts'),
    'utf8'
  );
  assert.match(adminFnSource, /upsertErr/);
  assert.match(adminFnSource, /settingsRes\.error/);
  assert.match(adminFnSource, /authResult\.dbError/);

  // Migration 009 ensures 007 tables exist before revoking/granting
  const migration009 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase', 'migrations', '009_fix_super_admin_permissions.sql'),
    'utf8'
  );
  assert.match(migration009, /create table if not exists public\.monitoring_settings/i);
  assert.match(migration009, /create table if not exists public\.login_history/i);
  assert.match(migration009, /create table if not exists public\.audit_events/i);
});
