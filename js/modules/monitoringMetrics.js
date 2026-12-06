/**
 * Pure computation helpers for Super Admin & Professor Monitoring Dashboards.
 * All metrics derive strictly from saved database records.
 */

import {
  computePlanTargetDate,
  getWeekDetailsSummary,
} from '../services/plannerService.js';

function toLocalIsoDate(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatSessionDuration(loginAt, logoutAt) {
  if (!loginAt || !logoutAt) return null;
  const start = new Date(loginAt).getTime();
  const end = new Date(logoutAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const totalMinutes = Math.max(1, Math.round((end - start) / 60000));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function resolveLoginSessionStatus(row, nowMs = Date.now()) {
  if (row?.logout_at) return 'Signed Out';
  if (row?.session_status === 'signed_out') return 'Signed Out';
  if (row?.expires_at) {
    const exp = new Date(row.expires_at).getTime();
    if (!Number.isNaN(exp) && exp <= nowMs) return 'Expired';
  }
  if (row?.session_status === 'expired') return 'Expired';
  return 'Active';
}

/**
 * Computes the KPI metrics for the Super Admin Overview.
 */
export function computeAdminOverviewMetrics({
  profiles = [],
  loginHistory = [],
  plans = [],
  tasks = [],
  dailyLogs = [],
} = {}) {
  const totalRegisteredUsers = profiles.length;
  const totalLearners = profiles.filter((p) => (p.role || 'learner') === 'learner').length;
  const totalProfessors = profiles.filter((p) => p.role === 'professor').length;
  const totalSuccessfulLogins = loginHistory.length;
  const totalProfessorAccessSessions = loginHistory.filter(
    (row) => row.role === 'professor'
  ).length;
  const totalPlansCreated = plans.length;
  const totalTasks = tasks.length;
  const totalCompletedTasks = tasks.filter((t) => t.status === 'Completed').length;
  const totalMinutes = dailyLogs.reduce(
    (sum, log) => sum + Number(log.duration_minutes || 0),
    0
  );
  const totalLearningHours = Number((totalMinutes / 60).toFixed(1));
  const overallProgress =
    totalTasks > 0 ? Math.round((totalCompletedTasks / totalTasks) * 100) : 0;

  return {
    totalRegisteredUsers,
    totalLearners,
    totalProfessors,
    totalSuccessfulLogins,
    totalProfessorAccessSessions,
    totalPlansCreated,
    totalTasks,
    totalCompletedTasks,
    totalLearningHours,
    overallProgress,
  };
}

/**
 * Enriches login_history rows with computed sessionStatus and sessionDuration.
 */
export function buildLoginHistoryRows(loginHistory = [], nowMs = Date.now()) {
  return loginHistory.map((row) => {
    const sessionStatus = resolveLoginSessionStatus(row, nowMs);
    const computedDuration = formatSessionDuration(row.login_at, row.logout_at);
    return {
      ...row,
      sessionStatus,
      sessionDuration:
        computedDuration ||
        (sessionStatus === 'Active' ? 'Active session' : 'Not recorded'),
    };
  });
}

/**
 * Extracts Professor Access History rows with explicit unverified label indicators.
 */
export function buildProfessorAccessHistory(loginHistory = [], nowMs = Date.now()) {
  return buildLoginHistoryRows(
    loginHistory.filter((row) => row.role === 'professor'),
    nowMs
  ).map((row) => ({
    ...row,
    enteredLabel: row.email || row.display_name || 'Unknown label',
    isVerifiedIdentity: Boolean(row.identity_verified),
  }));
}

/**
 * Filters chronological audit timeline events by date, eventType, and user.
 */
export function filterAuditEvents(
  events = [],
  { date = '', eventType = 'all', userId = 'all' } = {}
) {
  return events.filter((ev) => {
    if (date && String(ev.created_at || '').slice(0, 10) !== date) {
      return false;
    }
    if (eventType !== 'all' && ev.event_type !== eventType) {
      return false;
    }
    if (userId !== 'all') {
      if (userId === 'professor_shared') {
        if (ev.actor_role !== 'professor' || ev.actor_user_id) return false;
      } else if (ev.actor_user_id !== userId) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Computes the 10 Professor Monitoring overview metrics for a learner's records.
 */
export function computeProfessorOverviewMetrics({
  skills = [],
  plans = [],
  weeks = [],
  tasks = [],
  dailyLogs = [],
} = {}) {
  const totalSkills = skills.length;
  const totalPlans = plans.length;
  const totalWeeksCreated = weeks.length;

  let completedWeeks = 0;
  let pendingWeeks = 0;

  for (const plan of plans) {
    const planTasks = tasks.filter((t) => t.plan_id === plan.id);
    for (let w = 1; w <= 12; w += 1) {
      const summary = getWeekDetailsSummary(planTasks, w);
      if (summary.status === 'Completed') {
        completedWeeks += 1;
      } else {
        pendingWeeks += 1;
      }
    }
  }

  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => t.status === 'Completed').length;
  const pendingTasks = totalTasks - completedTasks;

  const totalMinutes = dailyLogs.reduce(
    (sum, log) => sum + Number(log.duration_minutes || 0),
    0
  );
  const totalLearningHours = Number((totalMinutes / 60).toFixed(1));
  const overallProgress =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  return {
    totalSkills,
    totalPlans,
    totalWeeksCreated,
    completedWeeks,
    pendingWeeks,
    totalTasks,
    completedTasks,
    pendingTasks,
    totalLearningHours,
    overallProgress,
  };
}

/**
 * Builds detailed per-plan and per-week monitoring breakdown for Professors & Super Admin.
 */
export function buildProfessorPlansBreakdown({
  skills = [],
  plans = [],
  weeks = [],
  tasks = [],
} = {}) {
  return plans.map((plan) => {
    const skill = skills.find((s) => s.id === plan.skill_id);
    const planTasks = tasks.filter((t) => t.plan_id === plan.id);
    const planWeeks = weeks
      .filter((w) => w.plan_id === plan.id)
      .slice()
      .sort((a, b) => a.week_number - b.week_number);

    let completedWeeks = 0;
    const weekDetails = Array.from({ length: 12 }, (_, idx) => {
      const weekNumber = idx + 1;
      const weekRec = planWeeks.find((w) => w.week_number === weekNumber);
      const weekTasks = planTasks.filter((t) => t.week_number === weekNumber);
      const summary = getWeekDetailsSummary(planTasks, weekNumber);
      if (summary.status === 'Completed') completedWeeks += 1;

      return {
        weekNumber,
        title: weekRec?.title || `Week ${weekNumber}`,
        objective: weekRec?.objective || '',
        topics: Array.isArray(weekRec?.topics) ? weekRec.topics : [],
        tasks: weekTasks,
        completedCount: summary.completed,
        pendingCount: summary.pending,
        totalCount: summary.total,
        percentage: summary.percentage,
        status: summary.status,
      };
    });

    const totalTasks = planTasks.length;
    const completedTasks = planTasks.filter((t) => t.status === 'Completed').length;
    const overallProgress =
      totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    return {
      planId: plan.id,
      skillId: plan.skill_id,
      skillName: skill?.name || 'Skill',
      title: plan.title,
      createdAt: plan.created_at || plan.start_date,
      startDate: plan.start_date,
      targetDate: plan.target_date || computePlanTargetDate(plan.start_date),
      objective: plan.objective || '',
      totalWeeks: weekDetails.length,
      completedWeeks,
      pendingWeeks: 12 - completedWeeks,
      totalTasks,
      completedTasks,
      overallProgress,
      weeks: weekDetails,
    };
  });
}

/**
 * Builds interactive weekly report rows across weeks 1..12.
 */
export function buildWeeklyReports({
  plans = [],
  weeks = [],
  tasks = [],
  dailyLogs = [],
  skillFilter = 'all',
  weekFilter = 'all',
} = {}) {
  const filteredPlans =
    skillFilter === 'all'
      ? plans
      : plans.filter((p) => p.skill_id === skillFilter);
  const planIds = new Set(filteredPlans.map((p) => p.id));

  const scopedWeeks = weeks.filter((w) => planIds.has(w.plan_id));
  const scopedTasks = tasks.filter(
    (t) =>
      (skillFilter === 'all' || t.skill_id === skillFilter) &&
      (planIds.size === 0 || planIds.has(t.plan_id))
  );
  const scopedLogs = dailyLogs.filter(
    (l) => skillFilter === 'all' || l.skill_id === skillFilter
  );

  const taskWeekMap = new Map(tasks.map((t) => [t.id, t.week_number]));

  const rows = [];
  for (let weekNumber = 1; weekNumber <= 12; weekNumber += 1) {
    if (weekFilter !== 'all' && Number(weekFilter) !== weekNumber) continue;

    const weekRecords = scopedWeeks.filter((w) => w.week_number === weekNumber);
    const objectives = weekRecords
      .map((w) => (w.objective || '').trim())
      .filter(Boolean);

    const summary = getWeekDetailsSummary(scopedTasks, weekNumber);
    let weekMinutes = 0;
    let learningSessions = 0;
    for (const log of scopedLogs) {
      const linkedWeek = log.task_id ? taskWeekMap.get(log.task_id) : null;
      if (linkedWeek === weekNumber) {
        weekMinutes += Number(log.duration_minutes || 0);
        learningSessions += 1;
      }
    }

    rows.push({
      weekNumber,
      objectives: objectives.length > 0 ? objectives.join(' · ') : 'No weekly objective recorded yet',
      tasksCompleted: summary.completed,
      tasksPending: summary.pending,
      totalTasks: summary.total,
      learningSessions,
      learningHours: Number((weekMinutes / 60).toFixed(1)),
      completionPercentage: summary.percentage,
      status: summary.status,
    });
  }

  return rows;
}

/**
 * Builds monthly report rows across the last 6 calendar months from real DB records.
 */
export function buildMonthlyReports({
  tasks = [],
  dailyLogs = [],
  monthsCount = 6,
  referenceDate = new Date(),
} = {}) {
  const ref = new Date(referenceDate);
  const totalTasksAll = tasks.length;
  const completedTasksAll = tasks.filter((t) => t.status === 'Completed').length;
  const overallProgress =
    totalTasksAll > 0 ? Math.round((completedTasksAll / totalTasksAll) * 100) : 0;

  const rows = [];
  for (let m = monthsCount - 1; m >= 0; m -= 1) {
    const monthDate = new Date(ref.getFullYear(), ref.getMonth() - m, 1);
    const ym = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
    const monthLabel = monthDate.toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
    });

    const monthLogs = dailyLogs.filter((l) => String(l.log_date || '').startsWith(ym));
    const minutes = monthLogs.reduce((sum, l) => sum + Number(l.duration_minutes || 0), 0);

    const monthTasks = tasks.filter((t) => {
      const stamp = String(t.updated_at || t.deadline || t.created_at || '');
      return stamp.startsWith(ym);
    });
    const completedTasks = monthTasks.filter((t) => t.status === 'Completed').length;
    const monthlyProgress =
      monthTasks.length > 0
        ? Math.round((completedTasks / monthTasks.length) * 100)
        : 0;

    rows.push({
      monthKey: ym,
      monthLabel,
      learningHours: Number((minutes / 60).toFixed(1)),
      learningSessions: monthLogs.length,
      completedTasks,
      totalMonthTasks: monthTasks.length,
      monthlyProgress,
      overallProgress,
    });
  }

  return rows;
}

/**
 * Returns completed tasks enriched with skill name, learner name, and completion date.
 */
export function buildCompletedTasksList({
  skills = [],
  tasks = [],
  profiles = [],
} = {}) {
  const skillMap = new Map(skills.map((s) => [s.id, s.name]));
  const profileMap = new Map(profiles.map((p) => [p.id, p.full_name]));

  return tasks
    .filter((t) => t.status === 'Completed')
    .slice()
    .sort((a, b) => {
      const da = String(a.updated_at || a.deadline || a.created_at || '');
      const db = String(b.updated_at || b.deadline || b.created_at || '');
      return db.localeCompare(da);
    })
    .map((t) => ({
      ...t,
      skillName: skillMap.get(t.skill_id) || 'Skill',
      learnerName: profileMap.get(t.user_id) || 'Learner',
      completionDate: t.updated_at || t.deadline || t.created_at || null,
    }));
}

/**
 * Aggregates time spent learning each day from daily_learning_logs.
 */
export function buildDailyTimeBreakdown(dailyLogs = []) {
  const byDate = new Map();
  for (const log of dailyLogs) {
    const date = log.log_date || '';
    if (!date) continue;
    const existing = byDate.get(date) || { date, sessionsCount: 0, totalMinutes: 0 };
    existing.sessionsCount += 1;
    existing.totalMinutes += Number(log.duration_minutes || 0);
    byDate.set(date, existing);
  }

  return Array.from(byDate.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((entry) => ({
      ...entry,
      totalHours: Number((entry.totalMinutes / 60).toFixed(1)),
    }));
}

/**
 * Computes skill-wise, plan-wise, task completion, and overall progress breakdowns.
 */
export function buildOverallProgressBreakdown({
  skills = [],
  plans = [],
  weeks = [],
  tasks = [],
} = {}) {
  const skillProgress = skills.map((s) => {
    const skillTasks = tasks.filter((t) => t.skill_id === s.id);
    const completed = skillTasks.filter((t) => t.status === 'Completed').length;
    const taskPct =
      skillTasks.length > 0
        ? Math.round((completed / skillTasks.length) * 100)
        : Number(s.progress_percentage || 0);
    return {
      skillId: s.id,
      name: s.name,
      category: s.category,
      status: s.status,
      completedTasks: completed,
      totalTasks: skillTasks.length,
      progressPercentage: Number(s.progress_percentage ?? taskPct),
    };
  });

  const planProgress = buildProfessorPlansBreakdown({ skills, plans, weeks, tasks });
  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => t.status === 'Completed').length;
  const taskCompletionPercentage =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  return {
    skillProgress,
    planProgress,
    taskCompletionPercentage,
    overallProgress: taskCompletionPercentage,
  };
}

/**
 * Builds daily learning monitoring feed enriched with skill name and tasks completed that day.
 */
export function buildDailyMonitoringFeed({
  skills = [],
  tasks = [],
  dailyLogs = [],
  profiles = [],
  dateFilter = '',
  skillFilter = 'all',
} = {}) {
  const skillMap = new Map(skills.map((s) => [s.id, s.name]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const profileMap = new Map(profiles.map((p) => [p.id, p.full_name]));

  return dailyLogs
    .filter((log) => {
      if (skillFilter !== 'all' && log.skill_id !== skillFilter) return false;
      if (dateFilter && log.log_date !== dateFilter) return false;
      return true;
    })
    .map((log) => {
      const linkedTask = log.task_id ? taskMap.get(log.task_id) : null;
      const completedOnDay = dailyLogs
        .filter(
          (other) =>
            other.log_date === log.log_date &&
            other.task_id &&
            other.task_status === 'Completed'
        )
        .map((other) => taskMap.get(other.task_id)?.title)
        .filter(Boolean);

      return {
        ...log,
        skillName: skillMap.get(log.skill_id) || 'Skill',
        learnerName: profileMap.get(log.user_id) || 'Learner',
        linkedTaskTitle: linkedTask?.title || null,
        completedTasksOnDay: [...new Set(completedOnDay)],
      };
    });
}

/**
 * Builds searchable and filterable historical learning records for Professor Monitoring (Part 5I).
 */
export function filterLearningHistoryRecords(
  { skills = [], plans = [], tasks = [], dailyLogs = [] } = {},
  { search = '', date = '', skillId = 'all', week = 'all', activityType = 'all' } = {}
) {
  const skillMap = new Map(skills.map((s) => [s.id, s.name]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const records = [];

  for (const s of skills) {
    records.push({
      id: `skill-${s.id}`,
      activityType: 'skill_created',
      activityLabel: 'Skill Created',
      date: String(s.created_at || s.start_date || '').slice(0, 10),
      skillId: s.id,
      skillName: s.name,
      weekNumber: null,
      title: s.name,
      description: `${s.category} (${s.current_level} → ${s.target_level})`,
      timestamp: s.created_at || s.start_date || '',
    });
  }

  for (const p of plans) {
    records.push({
      id: `plan-${p.id}`,
      activityType: 'plan_created',
      activityLabel: 'Learning Plan Created',
      date: String(p.created_at || p.start_date || '').slice(0, 10),
      skillId: p.skill_id,
      skillName: skillMap.get(p.skill_id) || 'Skill',
      weekNumber: null,
      title: p.title,
      description: p.objective || `Start ${p.start_date}`,
      timestamp: p.created_at || p.start_date || '',
    });
  }

  for (const t of tasks) {
    const isCompleted = t.status === 'Completed';
    const stamp = isCompleted
      ? t.updated_at || t.deadline || t.created_at
      : t.created_at || t.planned_date || t.deadline;
    records.push({
      id: `task-${t.id}`,
      activityType: isCompleted ? 'task_completed' : 'task_updated',
      activityLabel: isCompleted ? 'Task Completed' : `Task (${t.status})`,
      date: String(stamp || '').slice(0, 10),
      skillId: t.skill_id,
      skillName: skillMap.get(t.skill_id) || 'Skill',
      weekNumber: t.week_number || null,
      title: t.title,
      description: `Week ${t.week_number} · Priority: ${t.priority} · Status: ${t.status}`,
      timestamp: stamp || '',
    });
  }

  for (const l of dailyLogs) {
    const linkedTask = l.task_id ? taskMap.get(l.task_id) : null;
    records.push({
      id: `log-${l.id}`,
      activityType: 'daily_session',
      activityLabel: 'Daily Learning Session',
      date: l.log_date || String(l.created_at || '').slice(0, 10),
      skillId: l.skill_id,
      skillName: skillMap.get(l.skill_id) || 'Skill',
      weekNumber: linkedTask?.week_number || null,
      title: l.topic_learned,
      description: `${l.duration_minutes} min · ${l.summary}`,
      timestamp: l.created_at || l.log_date || '',
    });
  }

  const query = String(search || '').trim().toLowerCase();

  return records
    .filter((rec) => {
      if (date && rec.date !== date) return false;
      if (skillId !== 'all' && rec.skillId !== skillId) return false;
      if (week !== 'all' && Number(rec.weekNumber) !== Number(week)) return false;
      if (activityType !== 'all' && rec.activityType !== activityType) return false;
      if (query) {
        const hay = `${rec.title} ${rec.description} ${rec.skillName} ${rec.activityLabel}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
}

/**
 * Computes daily, weekly, monthly, and total learning hours strictly from daily_learning_logs.
 */
export function computeLearningHoursCharts(
  dailyLogs = [],
  referenceDate = new Date()
) {
  const ref = new Date(referenceDate);
  ref.setHours(0, 0, 0, 0);

  const minutesByDate = new Map();
  let totalMinutes = 0;

  for (const log of dailyLogs) {
    const mins = Number(log.duration_minutes || 0);
    totalMinutes += mins;
    minutesByDate.set(
      log.log_date,
      (minutesByDate.get(log.log_date) || 0) + mins
    );
  }

  // Daily (last 14 days)
  const dailySeries = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const d = new Date(ref);
    d.setDate(d.getDate() - offset);
    const iso = toLocalIsoDate(d);
    const mins = minutesByDate.get(iso) || 0;
    dailySeries.push({
      date: iso,
      label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      hours: Number((mins / 60).toFixed(1)),
      minutes: mins,
    });
  }

  // Weekly (last 8 weeks)
  const weeklySeries = [];
  for (let w = 7; w >= 0; w -= 1) {
    const end = new Date(ref);
    end.setDate(end.getDate() - w * 7);
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    const startIso = toLocalIsoDate(start);
    const endIso = toLocalIsoDate(end);

    let mins = 0;
    for (const log of dailyLogs) {
      if (log.log_date >= startIso && log.log_date <= endIso) {
        mins += Number(log.duration_minutes || 0);
      }
    }

    weeklySeries.push({
      label: `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
      hours: Number((mins / 60).toFixed(1)),
      minutes: mins,
    });
  }

  // Monthly (last 6 calendar months)
  const monthlySeries = [];
  for (let m = 5; m >= 0; m -= 1) {
    const monthDate = new Date(ref.getFullYear(), ref.getMonth() - m, 1);
    const ym = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
    let mins = 0;
    for (const log of dailyLogs) {
      if (String(log.log_date || '').startsWith(ym)) {
        mins += Number(log.duration_minutes || 0);
      }
    }
    monthlySeries.push({
      label: monthDate.toLocaleDateString(undefined, { month: 'short' }),
      hours: Number((mins / 60).toFixed(1)),
      minutes: mins,
    });
  }

  return {
    dailySeries,
    weeklySeries,
    monthlySeries,
    totalMinutes,
    totalHours: Number((totalMinutes / 60).toFixed(1)),
  };
}
