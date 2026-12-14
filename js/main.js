import { qs } from './modules/dom.js';
import {
  extractSkillIdFromRoute,
  getHomeRouteForRole,
  resolveAuthRedirect,
  ROLES,
} from './modules/authGuard.js';
import { initAdminController } from './modules/adminController.js';
import { initAuthController } from './modules/authController.js';
import { initAnalyticsController } from './modules/analyticsController.js';
import { initDailyProgressController } from './modules/dailyProgressController.js';
import { initDashboardController } from './modules/dashboardController.js';
import { applyRealtimeRecordChange } from './modules/dashboardMetrics.js';
import { initNavigation } from './modules/navigation.js';
import { initPlannerController } from './modules/plannerController.js';
import { initProfessorController } from './modules/professorController.js';
import { initProfileController } from './modules/profileController.js';
import { createRouter } from './modules/router.js';
import { initSkillsController } from './modules/skillsController.js';
import { appStore } from './modules/state.js';
import {
  getCurrentSession,
  logout,
  onAuthStateChange,
} from './services/authService.js';
import { listAllPlans, listAllTasks } from './services/plannerService.js';
import {
  notifyMonitoringSync,
  subscribeToProfessorMonitoring,
  subscribeToSuperAdminMonitoring,
  subscribeToUserWorkspace,
  unsubscribeFromMonitoringChannels,
  unsubscribeFromUserWorkspace,
} from './services/realtimeService.js';
import {
  logoutProfessorSession,
  logoutSuperAdminSession,
  recordAuthAuditEvent,
  resolveAuthenticatedRole,
  verifyProfessorSession,
  verifySuperAdminSession,
} from './services/roleAuthService.js';
import { initSupabase } from './services/supabaseClient.js';
import { logger } from './utils/logger.js';

const ROUTE_META = {
  '/': {
    title: 'Dashboard',
    subtitle: 'Live learning overview & real-time progress analytics.',
  },
  '/skills': {
    title: 'My Skills',
    subtitle: 'Add, search, filter, and manage your learning skills',
  },
  '/skill-detail': {
    title: 'Skill Learning Plan',
    subtitle: 'Detailed objectives, proficiency benchmarks, and progress',
  },
  '/planner': {
    title: '12-Week Planner',
    subtitle: 'Weekly roadmap, learning topics, tasks, and deadlines',
  },
  '/practice': {
    title: 'Daily Progress',
    subtitle: 'Log daily learning, difficulties, resources, and task updates',
  },
  '/analytics': {
    title: 'History & Analytics',
    subtitle: 'Learning trends, task breakdown, consistency & achievements',
  },
  '/profile': {
    title: 'Profile',
    subtitle: 'Manage your learner account & weekly study target',
  },
};

function renderStatus(state) {
  const authConfigBannerEl = qs('#auth-config-banner');

  if (authConfigBannerEl) {
    authConfigBannerEl.hidden = state.supabaseStatus === 'ready';
    if (state.supabaseStatus === 'error' && state.supabaseMessage) {
      authConfigBannerEl.className = 'alert alert--error';
      authConfigBannerEl.textContent = state.supabaseMessage;
    } else {
      authConfigBannerEl.className = 'alert alert--info';
    }
  }
}

async function bootstrap() {
  logger.info('Bootstrapping Skill Tracker...');

  let router = null;
  let skillsController = null;
  let plannerController = null;
  let dailyProgressController = null;
  let dashboardController = null;
  let analyticsController = null;
  let adminController = null;
  let professorController = null;

  const navigation = initNavigation();

  function refreshAllViews() {
    dashboardController?.renderDashboard();
    analyticsController?.renderAnalytics();
    skillsController?.renderSkillsList();
    dailyProgressController?.renderDailyProgress();
    profileController?.renderProfileStats();
    const detailId = extractSkillIdFromRoute(appStore.getState().currentRoute);
    if (detailId) {
      skillsController?.renderSkillDetail(detailId);
    }
  }

  function handleSkillProgressSynced(updatedSkill) {
    if (!updatedSkill) return;
    const { skills } = appStore.getState();
    const nextSkills = applyRealtimeRecordChange(skills, 'UPDATE', updatedSkill);
    appStore.setState({ skills: nextSkills });
    refreshAllViews();
    notifyMonitoringSync('skills');
  }

  dashboardController = initDashboardController({
    onOpenPlannerWeek: (skillId, weekNumber) =>
      plannerController?.openPlannerForSkill(skillId, weekNumber),
  });

  analyticsController = initAnalyticsController();

  const profileController = initProfileController({
    onProfileUpdated: (user, profile) => {
      navigation.syncUserSummary(user, profile);
      dashboardController?.renderDashboard();
      notifyMonitoringSync('profiles');
    },
  });

  plannerController = initPlannerController({
    onNavigate: (path) => router?.navigate(path),
    onSkillProgressSynced: handleSkillProgressSynced,
    onWorkspaceDataChanged: () => {
      dashboardController?.renderDashboard();
      analyticsController?.renderAnalytics();
      const activeSkillId =
        qs('#log-skill-select')?.value || appStore.getState().skills[0]?.id;
      if (activeSkillId) {
        dailyProgressController?.refreshTasksForSkill(activeSkillId);
      }
      dailyProgressController?.renderDailyProgress();
      notifyMonitoringSync('planner');
    },
  });

  dailyProgressController = initDailyProgressController({
    onSkillProgressSynced: handleSkillProgressSynced,
    onWorkspaceDataChanged: () => {
      dashboardController?.renderDashboard();
      analyticsController?.renderAnalytics();
      plannerController?.renderPlanner();
      notifyMonitoringSync('daily_learning_logs');
    },
  });

  skillsController = initSkillsController({
    onNavigate: (path) => router?.navigate(path),
    onOpenPlanner: (skillId) => plannerController.openPlannerForSkill(skillId),
    onSkillsChanged: () => {
      refreshAllViews();
      notifyMonitoringSync('skills');
    },
  });

  adminController = initAdminController({
    onLogout: () => handleSignedOut(),
  });

  professorController = initProfessorController({
    onLogout: () => handleSignedOut(),
  });

  appStore.subscribe(renderStatus);

  function handleRealtimeChange(table, payload) {
    const { eventType, new: newRow, old: oldRow } = payload || {};
    const state = appStore.getState();

    if (table === 'skills') {
      const nextSkills = applyRealtimeRecordChange(
        state.skills,
        eventType,
        newRow,
        oldRow,
        { prependOnInsert: true }
      );
      appStore.setState({ skills: nextSkills });
      refreshAllViews();
      plannerController.renderPlanner();
      return;
    }

    if (table === 'learning_plans') {
      const nextPlans = applyRealtimeRecordChange(
        state.allPlans,
        eventType,
        newRow,
        oldRow,
        { prependOnInsert: true }
      );
      const activePlanMatch =
        newRow?.skill_id === state.plannerSkillId ||
        oldRow?.id === state.activePlan?.id;
      appStore.setState({
        allPlans: nextPlans,
        activePlan:
          activePlanMatch && eventType === 'DELETE'
            ? null
            : newRow?.skill_id === state.plannerSkillId
              ? newRow
              : state.activePlan,
      });
      dashboardController.renderDashboard();
      analyticsController.renderAnalytics();
      plannerController.renderPlanner();
      return;
    }

    if (table === 'plan_weeks') {
      if (
        newRow?.plan_id === state.activePlan?.id ||
        oldRow?.plan_id === state.activePlan?.id
      ) {
        const nextWeeks = applyRealtimeRecordChange(
          state.planWeeks,
          eventType,
          newRow,
          oldRow
        ).sort((a, b) => a.week_number - b.week_number);
        appStore.setState({ planWeeks: nextWeeks });
        plannerController.renderPlanner();
      }
      return;
    }

    if (table === 'learning_tasks') {
      const nextAllTasks = applyRealtimeRecordChange(
        state.allTasks,
        eventType,
        newRow,
        oldRow
      );
      const affectsActivePlan =
        newRow?.plan_id === state.activePlan?.id ||
        oldRow?.plan_id === state.activePlan?.id ||
        state.planTasks.some((t) => t.id === (newRow?.id || oldRow?.id));

      const nextPlanTasks = affectsActivePlan
        ? applyRealtimeRecordChange(state.planTasks, eventType, newRow, oldRow)
        : state.planTasks;

      appStore.setState({
        allTasks: nextAllTasks,
        planTasks: nextPlanTasks,
      });
      dashboardController.renderDashboard();
      analyticsController.renderAnalytics();
      plannerController.renderPlanner();
      if (state.currentRoute === '/practice') {
        const activeSkillId = qs('#log-skill-select')?.value;
        if (activeSkillId) {
          dailyProgressController.refreshTasksForSkill(activeSkillId);
        }
        dailyProgressController.renderDailyProgress();
      }
      return;
    }

    if (table === 'daily_learning_logs') {
      const nextLogs = applyRealtimeRecordChange(
        state.dailyLogs,
        eventType,
        newRow,
        oldRow,
        { prependOnInsert: true }
      );
      appStore.setState({ dailyLogs: nextLogs });
      dashboardController.renderDashboard();
      analyticsController.renderAnalytics();
      dailyProgressController.renderDailyProgress();
    }
  }

  function applyRouteGuard(route) {
    const { session, adminSession, professorSession, userRole, isRecoveryMode } =
      appStore.getState();
    const isAuthenticated = Boolean(
      session?.user || adminSession?.token || professorSession?.token
    );
    const activeRole = adminSession?.token
      ? ROLES.SUPER_ADMIN
      : professorSession?.token
        ? ROLES.PROFESSOR
        : userRole || ROLES.LEARNER;

    const redirectTarget = resolveAuthRedirect(
      route,
      isAuthenticated,
      isRecoveryMode,
      activeRole
    );

    if (redirectTarget) {
      router.navigate(redirectTarget);
      return;
    }

    appStore.setState({ currentRoute: route });
    navigation.syncShell(isAuthenticated, isRecoveryMode, activeRole);

    if (!isAuthenticated || isRecoveryMode) {
      navigation.syncActiveRoute(route);
      return;
    }

    if (activeRole === ROLES.SUPER_ADMIN) {
      adminController.syncAdminRoute(route);
      adminController.renderAdminDashboard();
      return;
    }

    if (activeRole === ROLES.PROFESSOR) {
      professorController.syncProfessorRoute(route);
      professorController.renderProfessorDashboard();
      return;
    }

    // Learner Workspace Routing
    const detailSkillId = extractSkillIdFromRoute(route);
    const meta = detailSkillId
      ? ROUTE_META['/skill-detail']
      : ROUTE_META[route];

    navigation.syncActiveRoute(route, meta);

    if (route === '/') {
      dashboardController.renderDashboard();
    }

    if (route === '/skills') {
      skillsController.renderSkillsList();
    }

    if (route === '/analytics') {
      analyticsController.renderAnalytics();
    }

    if (route === '/profile') {
      profileController.renderProfileStats();
    }

    if (detailSkillId) {
      skillsController.renderSkillDetail(detailSkillId);
    }

    if (route === '/practice') {
      dailyProgressController.renderDailyProgress();
      const { skills } = appStore.getState();
      const activeSkillId = qs('#log-skill-select')?.value || skills[0]?.id;
      if (activeSkillId) {
        dailyProgressController.refreshTasksForSkill(activeSkillId);
      }
    }

    if (route === '/planner') {
      const { plannerSkillId, skills } = appStore.getState();
      const hasSelectedSkill = skills.some((s) => s.id === plannerSkillId);
      if (!hasSelectedSkill && skills.length > 0) {
        plannerController.loadPlannerForSkill(skills[0].id);
      } else if (skills.length === 0) {
        plannerController.clearPlanner();
      } else {
        plannerController.renderPlanner();
      }
    }
  }

  router = createRouter({
    onRouteChange: (route) => {
      applyRouteGuard(route);
    },
  });

  let loadedUserId = null;
  let sessionLoadPromise = null;

  async function handleAdminSessionActivated(
    adminSession,
    { redirectToDashboard = true } = {}
  ) {
    await unsubscribeFromUserWorkspace();
    appStore.setState({
      adminSession,
      professorSession: null,
      userRole: ROLES.SUPER_ADMIN,
      isRecoveryMode: false,
    });

    await adminController.refreshSnapshot();

    await subscribeToSuperAdminMonitoring({
      includePostgresChanges: false,
      onTableChange: () => {
        adminController.refreshSnapshot();
      },
      onStatusChange: (status) => {
        appStore.setState({ monitoringRealtimeStatus: status });
        adminController.renderAdminDashboard();
      },
    });

    if (redirectToDashboard) {
      router.navigate('/admin');
    } else {
      applyRouteGuard(router.getCurrentRoute());
    }
  }

  async function handleProfessorSessionActivated(
    professorSession,
    { redirectToDashboard = true } = {}
  ) {
    await unsubscribeFromUserWorkspace();
    appStore.setState({
      adminSession: null,
      professorSession,
      userRole: ROLES.PROFESSOR,
      isRecoveryMode: false,
    });

    await professorController.refreshSnapshot();

    await subscribeToProfessorMonitoring({
      includePostgresChanges: false,
      onUpdate: () => {
        professorController.refreshSnapshot();
      },
      onStatusChange: (status) => {
        appStore.setState({ monitoringRealtimeStatus: status });
        professorController.renderProfessorDashboard();
      },
    });

    if (redirectToDashboard) {
      router.navigate('/professor');
    } else {
      applyRouteGuard(router.getCurrentRoute());
    }
  }

  async function handleAuthenticatedSession(
    session,
    {
      redirectToDashboard = false,
      preloadedProfile = null,
      recordLoginAudit = false,
    } = {}
  ) {
    const targetUserId = session?.user?.id;
    if (!targetUserId) return;

    if (loadedUserId === targetUserId && !sessionLoadPromise) {
      appStore.setState({ session, isRecoveryMode: false });
      const activeRole = appStore.getState().userRole || ROLES.LEARNER;
      if (redirectToDashboard) {
        router.navigate(getHomeRouteForRole(activeRole));
      } else {
        applyRouteGuard(router.getCurrentRoute());
      }
      return;
    }

    if (sessionLoadPromise && loadedUserId === targetUserId) {
      await sessionLoadPromise;
      if (redirectToDashboard) {
        router.navigate(getHomeRouteForRole(appStore.getState().userRole));
      }
      return;
    }

    loadedUserId = targetUserId;
    appStore.setState({
      session,
      professorSession: null,
      isRecoveryMode: false,
      // Mark daily records as loading before subscribers (including Road to Glory)
      // react to the new session, preventing challenge expiry checks on an empty array.
      dailyLogs: [],
      dailyLogsLoading: true,
    });

    let resolvedRole = ROLES.LEARNER;

    sessionLoadPromise = (async () => {
      const profile =
        preloadedProfile || (await profileController.loadUserProfile(session.user));

      if (profile?.account_status === 'suspended') {
        await logout();
        loadedUserId = null;
        appStore.setState({ session: null, profile: null, userRole: ROLES.LEARNER });
        router.navigate('/login');
        return;
      }

      resolvedRole = resolveAuthenticatedRole(profile);
      appStore.setState({ profile, userRole: resolvedRole });

      if (recordLoginAudit) {
        recordAuthAuditEvent({
          eventType: 'auth.login.success',
          accessToken: session.access_token,
        });
      }

      if (resolvedRole === ROLES.SUPER_ADMIN) {
        await adminController.refreshSnapshot();
        await subscribeToSuperAdminMonitoring({
          onTableChange: () => {
            adminController.refreshSnapshot();
          },
          onStatusChange: (status) => {
            appStore.setState({ monitoringRealtimeStatus: status });
            adminController.renderAdminDashboard();
          },
        });
        return;
      }

      if (resolvedRole === ROLES.PROFESSOR) {
        await professorController.refreshSnapshot();
        await subscribeToProfessorMonitoring({
          onUpdate: () => {
            professorController.refreshSnapshot();
          },
          onStatusChange: (status) => {
            appStore.setState({ monitoringRealtimeStatus: status });
            professorController.renderProfessorDashboard();
          },
        });
        return;
      }

      // Learner workspace bootstrap
      const [skills, plansRes, tasksRes] = await Promise.all([
        skillsController.loadUserSkills(targetUserId),
        listAllPlans(targetUserId),
        listAllTasks(targetUserId),
        dailyProgressController.loadDailyLogs(targetUserId),
      ]);

      appStore.setState({
        allPlans: plansRes.plans || [],
        allTasks: tasksRes.tasks || [],
      });

      if (skills.length > 0) {
        await plannerController.loadPlannerForSkill(skills[0].id);
      } else {
        plannerController.renderPlanner();
      }

      navigation.syncUserSummary(session.user, profile);
      dashboardController.renderDashboard();
      analyticsController.renderAnalytics();
      profileController.renderProfileStats();

      await subscribeToUserWorkspace(targetUserId, {
        onTableChange: handleRealtimeChange,
        onStatusChange: (status) => {
          appStore.setState({ realtimeStatus: status });
          dashboardController.renderDashboard();
        },
      });
    })();

    try {
      await sessionLoadPromise;
    } finally {
      sessionLoadPromise = null;
    }

    if (redirectToDashboard) {
      router.navigate(getHomeRouteForRole(resolvedRole));
    } else {
      applyRouteGuard(router.getCurrentRoute());
    }
  }

  let isSigningOut = false;

  async function handleSignedOut() {
    if (isSigningOut) return;
    isSigningOut = true;

    try {
      const { session, adminSession, professorSession } = appStore.getState();

      if (adminSession?.token) {
        await logoutSuperAdminSession();
      }

      if (professorSession?.token) {
        await logoutProfessorSession();
      }

      if (session?.access_token) {
        await recordAuthAuditEvent({
          eventType: 'auth.logout',
          accessToken: session.access_token,
        });
        await logout();
      }

      loadedUserId = null;
      sessionLoadPromise = null;
      await unsubscribeFromUserWorkspace();
      await unsubscribeFromMonitoringChannels();

      appStore.setState({
        session: null,
        profile: null,
        userRole: ROLES.LEARNER,
        adminSession: null,
        professorSession: null,
        isRecoveryMode: false,
        allPlans: [],
        allTasks: [],
        adminSnapshot: null,
        professorSnapshot: null,
        realtimeStatus: 'disconnected',
        monitoringRealtimeStatus: 'disconnected',
      });
      skillsController.clearSkills();
      plannerController.clearPlanner();
      dailyProgressController.clearDailyLogs();
      dashboardController.renderDashboard();
      analyticsController.renderAnalytics();
      navigation.syncShell(false, false, ROLES.LEARNER);
      router.navigate('/login');
    } finally {
      isSigningOut = false;
    }
  }

  initAuthController({
    onAuthSuccess: async (session) => {
      if (session) {
        await handleAuthenticatedSession(session, {
          redirectToDashboard: true,
          recordLoginAudit: true,
        });
      }
    },
    onAdminAuthSuccess: async ({ adminSession, session, profile } = {}) => {
      if (adminSession?.token) {
        await handleAdminSessionActivated(adminSession, {
          redirectToDashboard: true,
        });
        return;
      }
      if (session) {
        await handleAuthenticatedSession(session, {
          redirectToDashboard: true,
          preloadedProfile: profile,
          recordLoginAudit: false,
        });
      }
    },
    onProfessorAuthSuccess: async (professorSession) => {
      if (professorSession) {
        await handleProfessorSessionActivated(professorSession, {
          redirectToDashboard: true,
        });
      }
    },
    onRecoveryComplete: async () => {
      const { session } = await getCurrentSession();
      if (session) {
        await handleAuthenticatedSession(session, {
          redirectToDashboard: true,
        });
      } else {
        await handleSignedOut();
      }
    },
    onLogout: () => {
      handleSignedOut();
    },
  });

  window.addEventListener('beforeunload', () => {
    unsubscribeFromUserWorkspace();
    unsubscribeFromMonitoringChannels();
  });

  const hasAuthCallbackHash = /(?:access_token|refresh_token|type=recovery|error_description)=/i.test(
    window.location.hash || ''
  );

  if (!hasAuthCallbackHash) {
    router.start();
  }

  const supabaseResult = await initSupabase();
  appStore.setState({
    supabaseStatus: supabaseResult.status,
    supabaseMessage: supabaseResult.message,
  });

  if (supabaseResult.status === 'ready') {
    onAuthStateChange(async (event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        await unsubscribeFromUserWorkspace();
        await unsubscribeFromMonitoringChannels();
        appStore.setState({ session: nextSession, isRecoveryMode: true });
        navigation.syncShell(false, true);
        router.navigate('/reset-password');
        return;
      }

      if (event === 'SIGNED_OUT') {
        if (!isSigningOut && appStore.getState().session) {
          await handleSignedOut();
        }
        return;
      }

      if (
        nextSession &&
        (event === 'SIGNED_IN' ||
          event === 'TOKEN_REFRESHED' ||
          event === 'USER_UPDATED')
      ) {
        const currentUserId = appStore.getState().session?.user?.id;
        appStore.setState({ session: nextSession });
        if (currentUserId !== nextSession.user.id) {
          await handleAuthenticatedSession(nextSession);
        } else {
          applyRouteGuard(router.getCurrentRoute());
        }
      }
    });

    const { session } = await getCurrentSession();
    if (hasAuthCallbackHash) {
      router.start();
    }
    if (session) {
      await handleAuthenticatedSession(session);
    } else {
      // Check for an active server-verified Super Admin or Professor session
      const adminSession = await verifySuperAdminSession();
      if (adminSession) {
        await handleAdminSessionActivated(adminSession, {
          redirectToDashboard: false,
        });
      } else {
        const profSession = await verifyProfessorSession();
        if (profSession) {
          await handleProfessorSessionActivated(profSession, {
            redirectToDashboard: false,
          });
        } else {
          applyRouteGuard(router.getCurrentRoute());
        }
      }
    }
  } else if (hasAuthCallbackHash) {
    router.start();
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);
