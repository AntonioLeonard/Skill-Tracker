/**
 * Minimal observable application state store.
 */
export function createStore(initialState = {}) {
  let state = { ...initialState };
  const listeners = new Set();

  return {
    getState() {
      return { ...state };
    },

    setState(partialState) {
      state = { ...state, ...partialState };
      for (const listener of listeners) {
        listener(state);
      }
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const appStore = createStore({
  currentRoute: '/login',
  supabaseStatus: 'unconfigured',
  supabaseMessage: 'Checking configuration...',
  session: null,
  profile: null,
  userRole: 'learner',
  adminSession: null,
  professorSession: null,
  isRecoveryMode: false,
  skills: [],
  skillsLoading: false,
  plannerSkillId: null,
  activePlan: null,
  planWeeks: [],
  planTasks: [],
  selectedWeek: 1,
  plannerLoading: false,
  allPlans: [],
  allTasks: [],
  dailyLogs: [],
  dailyLogsLoading: false,
  realtimeStatus: 'disconnected',
  adminSnapshot: null,
  professorSnapshot: null,
  monitoringRealtimeStatus: 'disconnected',
});
