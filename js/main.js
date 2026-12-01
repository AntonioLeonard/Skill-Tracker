import { qs } from './modules/dom.js';
import {
  extractSkillIdFromRoute,
  resolveAuthRedirect,
} from './modules/authGuard.js';
import { initAuthController } from './modules/authController.js';
import { initAnalyticsController } from './modules/analyticsController.js';
import { initDailyProgressController } from './modules/dailyProgressController.js';
import { initDashboardController } from './modules/dashboardController.js';
import { applyRealtimeRecordChange } from './modules/dashboardMetrics.js';
import { initNavigation } from './modules/navigation.js';
import { initPlannerController } from './modules/plannerController.js';
import { initProfileController } from './modules/profileController.js';
import { createRouter } from './modules/router.js';
import { initSkillsController } from './modules/skillsController.js';
import { appStore } from './modules/state.js';
import { getCurrentSession, onAuthStateChange } from './services/authService.js';
import { listAllPlans, listAllTasks } from './services/plannerService.js';
import {
  subscribeToUserWorkspace,
  unsubscribeFromUserWorkspace,
} from './services/realtimeService.js';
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

  const navigation = initNavigation();

  function refreshAllViews() {
    dashboardController?.renderDashboard();
    analyticsController?.renderAnalytics();
    skillsController?.renderSkillsList();
    dailyProgressController?.renderDailyProgress();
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
    },
  });

  dailyProgressController = initDailyProgressController({
    onSkillProgressSynced: handleSkillProgressSynced,
    onWorkspaceDataChanged: () => {
      dashboardController?.renderDashboard();
      analyticsController?.renderAnalytics();
      plannerController?.renderPlanner();
    },
  });

  skillsController = initSkillsController({
    onNavigate: (path) => router?.navigate(path),
    onOpenPlanner: (skillId) => plannerController.openPlannerForSkill(skillId),
    onSkillsChanged: () => refreshAllViews(),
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
    const { session, isRecoveryMode } = appStore.getState();
    const isAuthenticated = Boolean(session?.user);
    const redirectTarget = resolveAuthRedirect(
      route,
      isAuthenticated,
      isRecoveryMode
    );

    if (redirectTarget) {
      router.navigate(redirectTarget);
      return;
    }

    const detailSkillId = extractSkillIdFromRoute(route);
    const meta = detailSkillId
      ? ROUTE_META['/skill-detail']
      : ROUTE_META[route];

    appStore.setState({ currentRoute: route });
    navigation.syncShell(isAuthenticated, isRecoveryMode);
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

  async function handleAuthenticatedSession(
    session,
    { redirectToDashboard = false } = {}
  ) {
    const targetUserId = session?.user?.id;
    if (!targetUserId) return;

    if (loadedUserId === targetUserId && !sessionLoadPromise) {
      appStore.setState({ session, isRecoveryMode: false });
      if (redirectToDashboard) {
        router.navigate('/');
      } else {
        applyRouteGuard(router.getCurrentRoute());
      }
      return;
    }

    if (sessionLoadPromise && loadedUserId === targetUserId) {
      await sessionLoadPromise;
      if (redirectToDashboard) {
        router.navigate('/');
      }
      return;
    }

    loadedUserId = targetUserId;
    appStore.setState({
      session,
      isRecoveryMode: false,
    });
    dashboardController.renderDashboard();

    sessionLoadPromise = (async () => {
      const [profile, skills, plansRes, tasksRes] = await Promise.all([
        profileController.loadUserProfile(session.user),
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
      router.navigate('/');
    } else {
      applyRouteGuard(router.getCurrentRoute());
    }
  }

  async function handleSignedOut() {
    if (!loadedUserId && !appStore.getState().session) {
      applyRouteGuard('/login');
      return;
    }
    loadedUserId = null;
    sessionLoadPromise = null;
    await unsubscribeFromUserWorkspace();
    appStore.setState({
      session: null,
      profile: null,
      isRecoveryMode: false,
      allPlans: [],
      allTasks: [],
      realtimeStatus: 'disconnected',
    });
    skillsController.clearSkills();
    plannerController.clearPlanner();
    dailyProgressController.clearDailyLogs();
    dashboardController.renderDashboard();
    analyticsController.renderAnalytics();
    navigation.syncShell(false, false);
    router.navigate('/login');
  }

  initAuthController({
    onAuthSuccess: async (session) => {
      if (session) {
        await handleAuthenticatedSession(session, {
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
        appStore.setState({ session: nextSession, isRecoveryMode: true });
        navigation.syncShell(false, true);
        router.navigate('/reset-password');
        return;
      }

      if (event === 'SIGNED_OUT' || !nextSession) {
        await handleSignedOut();
        return;
      }

      if (
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED'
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
      applyRouteGuard(router.getCurrentRoute());
    }
  } else if (hasAuthCallbackHash) {
    router.start();
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);
