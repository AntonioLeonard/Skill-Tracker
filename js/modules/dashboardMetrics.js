/**
 * Pure Dashboard Metrics & Realtime State-Merge Helpers
 */

import { getUpcomingTasks } from '../services/plannerService.js';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Applies a Supabase Realtime postgres_changes record event idempotently
 * so database state remains the single source of truth without duplicate rows.
 */
export function applyRealtimeRecordChange(
  collection = [],
  eventType,
  newRow = null,
  oldRow = null,
  { prependOnInsert = false } = {}
) {
  if (eventType === 'DELETE') {
    const targetId = oldRow?.id;
    if (!targetId) return collection;
    return collection.filter((item) => item.id !== targetId);
  }

  if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRow?.id) {
    const exists = collection.some((item) => item.id === newRow.id);
    if (exists) {
      return collection.map((item) => (item.id === newRow.id ? newRow : item));
    }
    return prependOnInsert ? [newRow, ...collection] : [...collection, newRow];
  }

  return collection;
}

/**
 * Builds the 7-day activity window ending on referenceDate (default: today).
 */
export function buildWeeklyActivitySeries(
  dailyLogs = [],
  referenceDate = new Date()
) {
  const durationByDate = new Map();
  for (const log of dailyLogs) {
    const prev = durationByDate.get(log.log_date) || 0;
    durationByDate.set(
      log.log_date,
      prev + Number(log.duration_minutes || 0)
    );
  }

  const series = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(referenceDate);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - offset);

    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const isoDate = `${yyyy}-${mm}-${dd}`;
    const minutes = durationByDate.get(isoDate) || 0;

    series.push({
      date: isoDate,
      label: WEEKDAY_SHORT[d.getDay()],
      minutes,
      hours: Number((minutes / 60).toFixed(1)),
    });
  }

  return series;
}

/**
 * Computes all 10 dashboard component datasets from store collections.
 * Handles zero-task situations cleanly (0% instead of NaN).
 */
export function computeDashboardMetrics({
  skills = [],
  allPlans = [],
  allTasks = [],
  dailyLogs = [],
  referenceDate = new Date(),
} = {}) {
  const totalSkills = skills.length;
  const activePlansCount = allPlans.length;

  const totalTasks = allTasks.length;
  const completedTasks = allTasks.filter(
    (task) => task.status === 'Completed'
  ).length;
  const overallProgress =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const totalLearningMinutes = dailyLogs.reduce(
    (sum, log) => sum + Number(log.duration_minutes || 0),
    0
  );
  const totalLearningHours = Number((totalLearningMinutes / 60).toFixed(1));

  const weeklyActivity = buildWeeklyActivitySeries(dailyLogs, referenceDate);
  const weeklyMinutes = weeklyActivity.reduce(
    (sum, day) => sum + day.minutes,
    0
  );
  const weeklyHours = Number((weeklyMinutes / 60).toFixed(1));

  // Skill-wise progress = completed tasks / total tasks * 100
  const skillProgressList = skills.map((skill) => {
    const skillTasks = allTasks.filter((t) => t.skill_id === skill.id);
    const skillTotal = skillTasks.length;
    const skillCompleted = skillTasks.filter(
      (t) => t.status === 'Completed'
    ).length;
    const progress =
      skillTotal > 0 ? Math.round((skillCompleted / skillTotal) * 100) : 0;

    return {
      id: skill.id,
      name: skill.name,
      category: skill.category,
      totalTasks: skillTotal,
      completedTasks: skillCompleted,
      progress,
    };
  });

  // Recent learning activities (already ordered newest-first, ensure deterministic sort)
  const recentActivities = dailyLogs
    .slice()
    .sort((a, b) => {
      if (a.log_date !== b.log_date) {
        return a.log_date > b.log_date ? -1 : 1;
      }
      return (b.created_at || '').localeCompare(a.created_at || '');
    })
    .slice(0, 5);

  const upcomingDeadlines = getUpcomingTasks(allTasks).slice(0, 6);

  // Aggregated 12-week timeline across all plans
  const timelineWeeks = Array.from({ length: 12 }, (_, idx) => {
    const weekNumber = idx + 1;
    const weekTasks = allTasks.filter((t) => t.week_number === weekNumber);
    const weekTotal = weekTasks.length;
    const weekCompleted = weekTasks.filter(
      (t) => t.status === 'Completed'
    ).length;
    const percentage =
      weekTotal > 0 ? Math.round((weekCompleted / weekTotal) * 100) : 0;

    return {
      weekNumber,
      total: weekTotal,
      completed: weekCompleted,
      percentage,
    };
  });

  return {
    totalSkills,
    activePlansCount,
    totalTasks,
    completedTasks,
    overallProgress,
    totalLearningMinutes,
    totalLearningHours,
    weeklyActivity,
    weeklyHours,
    skillProgressList,
    recentActivities,
    upcomingDeadlines,
    timelineWeeks,
  };
}
