/**
 * Pure Learning History & Analytics Calculations
 * All metrics derive strictly from actual database records.
 */

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function toIsoDate(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getMondayStart(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

/**
 * Computes weekly study hours over the past `numWeeks` calendar weeks (Mon–Sun).
 */
export function computeWeeklyHoursSeries(
  dailyLogs = [],
  numWeeks = 8,
  referenceDate = new Date()
) {
  const currentMonday = getMondayStart(referenceDate);
  const series = [];

  for (let i = numWeeks - 1; i >= 0; i -= 1) {
    const weekStart = new Date(currentMonday);
    weekStart.setDate(currentMonday.getDate() - i * 7);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);

    const startIso = toIsoDate(weekStart);
    const endIso = toIsoDate(weekEnd);

    const matchingLogs = dailyLogs.filter(
      (log) => log.log_date >= startIso && log.log_date <= endIso
    );
    const minutes = matchingLogs.reduce(
      (sum, log) => sum + Number(log.duration_minutes || 0),
      0
    );

    series.push({
      startDate: startIso,
      endDate: endIso,
      label: `${MONTH_SHORT[weekStart.getMonth()]} ${weekStart.getDate()}`,
      minutes,
      hours: Number((minutes / 60).toFixed(1)),
      sessions: matchingLogs.length,
    });
  }

  return series;
}

/**
 * Computes monthly study hours over the past `numMonths` calendar months.
 */
export function computeMonthlyHoursSeries(
  dailyLogs = [],
  numMonths = 6,
  referenceDate = new Date()
) {
  const series = [];

  for (let i = numMonths - 1; i >= 0; i -= 1) {
    const monthDate = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth() - i,
      1
    );
    const yyyy = monthDate.getFullYear();
    const mm = String(monthDate.getMonth() + 1).padStart(2, '0');
    const prefix = `${yyyy}-${mm}`;

    const matchingLogs = dailyLogs.filter((log) =>
      String(log.log_date || '').startsWith(prefix)
    );
    const minutes = matchingLogs.reduce(
      (sum, log) => sum + Number(log.duration_minutes || 0),
      0
    );

    series.push({
      monthKey: prefix,
      label: `${MONTH_SHORT[monthDate.getMonth()]}`,
      minutes,
      hours: Number((minutes / 60).toFixed(1)),
      sessions: matchingLogs.length,
    });
  }

  return series;
}

/**
 * Computes 30-day activity cells and consecutive-day streak metrics.
 */
export function computeConsistencyMetrics(
  dailyLogs = [],
  daysWindow = 30,
  referenceDate = new Date()
) {
  const minutesByDate = new Map();
  for (const log of dailyLogs) {
    const prev = minutesByDate.get(log.log_date) || 0;
    minutesByDate.set(
      log.log_date,
      prev + Number(log.duration_minutes || 0)
    );
  }

  const cells = [];
  for (let i = daysWindow - 1; i >= 0; i -= 1) {
    const d = new Date(referenceDate);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const iso = toIsoDate(d);
    const minutes = minutesByDate.get(iso) || 0;

    let intensity = 'none';
    if (minutes >= 90) intensity = 'high';
    else if (minutes >= 45) intensity = 'mid';
    else if (minutes > 0) intensity = 'low';

    cells.push({
      date: iso,
      dayNumber: d.getDate(),
      minutes,
      intensity,
    });
  }

  const activeDaysInWindow = cells.filter((c) => c.minutes > 0).length;

  // Compute current streak ending today (or yesterday if today has no log yet)
  const loggedDatesSet = new Set(
    [...minutesByDate.entries()]
      .filter(([, mins]) => mins > 0)
      .map(([date]) => date)
  );

  let currentStreak = 0;
  const cursor = new Date(referenceDate);
  cursor.setHours(0, 0, 0, 0);

  if (!loggedDatesSet.has(toIsoDate(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (loggedDatesSet.has(toIsoDate(cursor))) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  // Compute longest streak across all logged dates
  const sortedDates = [...loggedDatesSet].sort();
  let longestStreak = 0;
  let running = 0;
  let prevTime = null;

  for (const iso of sortedDates) {
    const time = new Date(`${iso}T00:00:00Z`).getTime();
    if (prevTime !== null && time - prevTime === 86400000) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prevTime = time;
  }

  return {
    cells,
    activeDaysInWindow,
    daysWindow,
    currentStreak,
    longestStreak,
  };
}

/**
 * Identifies 12-week learning plans whose tasks are 100% completed.
 */
export function computeCompletedPlans(
  allPlans = [],
  allTasks = [],
  skills = []
) {
  const skillNameById = new Map(skills.map((s) => [s.id, s.name]));

  const completedPlans = allPlans
    .map((plan) => {
      const planTasks = allTasks.filter((t) => t.plan_id === plan.id);
      const totalTasks = planTasks.length;
      const completedTasks = planTasks.filter(
        (t) => t.status === 'Completed'
      ).length;
      const isCompleted = totalTasks > 0 && completedTasks === totalTasks;

      return {
        ...plan,
        skillName: skillNameById.get(plan.skill_id) || 'Skill',
        totalTasks,
        completedTasks,
        isCompleted,
      };
    })
    .filter((plan) => plan.isCompleted);

  return {
    completedPlans,
    totalPlans: allPlans.length,
  };
}

/**
 * Computes milestone achievements strictly from real user records.
 */
export function computeAchievements({
  skills = [],
  allTasks = [],
  dailyLogs = [],
} = {}) {
  const totalTasks = allTasks.length;
  const completedTasks = allTasks.filter(
    (t) => t.status === 'Completed'
  ).length;
  const overallProgress =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const totalMinutes = dailyLogs.reduce(
    (sum, log) => sum + Number(log.duration_minutes || 0),
    0
  );
  const totalHours = Number((totalMinutes / 60).toFixed(1));

  const completedSkillsCount = skills.filter((skill) => {
    if (skill.status === 'completed') return true;
    const skillTasks = allTasks.filter((t) => t.skill_id === skill.id);
    return (
      skillTasks.length > 0 &&
      skillTasks.every((t) => t.status === 'Completed')
    );
  }).length;

  return [
    {
      id: 'first-task',
      title: 'First Task Completed',
      description: 'Complete your very first planned learning task.',
      unlocked: completedTasks >= 1,
      progressLabel:
        completedTasks >= 1
          ? `Unlocked (${completedTasks} completed)`
          : '0 / 1 task completed',
    },
    {
      id: 'first-10-hours',
      title: 'First 10 Learning Hours',
      description: 'Log 10.0 cumulative hours of focused study.',
      unlocked: totalHours >= 10,
      progressLabel:
        totalHours >= 10
          ? `Unlocked (${totalHours.toFixed(1)} hrs)`
          : `${totalHours.toFixed(1)} / 10.0 hrs`,
    },
    {
      id: 'first-skill',
      title: 'First Skill Completed',
      description: 'Bring at least one skill to completed status.',
      unlocked: completedSkillsCount >= 1,
      progressLabel:
        completedSkillsCount >= 1
          ? `Unlocked (${completedSkillsCount} skill)`
          : '0 / 1 skill completed',
    },
    {
      id: 'progress-50',
      title: '50% Learning Progress',
      description: 'Reach at least 50% overall task completion.',
      unlocked: totalTasks > 0 && overallProgress >= 50,
      progressLabel:
        totalTasks > 0
          ? `${overallProgress}% / 50% overall`
          : 'Add tasks to start',
    },
    {
      id: 'progress-100',
      title: '100% Learning Progress',
      description: 'Complete all active tasks across your learning plans.',
      unlocked: totalTasks > 0 && overallProgress === 100,
      progressLabel:
        totalTasks > 0
          ? `${overallProgress}% / 100% overall`
          : 'Add tasks to start',
    },
  ];
}

/**
 * Filters daily learning logs by skill and inclusive date bounds, newest first.
 */
export function filterLearningHistory(
  dailyLogs = [],
  { skillId = 'all', fromDate = '', toDate = '' } = {}
) {
  return dailyLogs
    .filter((log) => {
      if (skillId && skillId !== 'all' && log.skill_id !== skillId) {
        return false;
      }
      if (fromDate && log.log_date < fromDate) {
        return false;
      }
      if (toDate && log.log_date > toDate) {
        return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => {
      if (a.log_date !== b.log_date) {
        return a.log_date > b.log_date ? -1 : 1;
      }
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
}

/**
 * Computes the complete analytics snapshot from live database collections.
 */
export function computeAnalyticsSnapshot({
  skills = [],
  allPlans = [],
  allTasks = [],
  dailyLogs = [],
  referenceDate = new Date(),
} = {}) {
  const totalSessions = dailyLogs.length;
  const totalMinutes = dailyLogs.reduce(
    (sum, log) => sum + Number(log.duration_minutes || 0),
    0
  );
  const totalHours = Number((totalMinutes / 60).toFixed(1));

  const weeklySeries = computeWeeklyHoursSeries(dailyLogs, 8, referenceDate);
  const monthlySeries = computeMonthlyHoursSeries(dailyLogs, 6, referenceDate);
  const currentWeek = weeklySeries[weeklySeries.length - 1] || {
    hours: 0,
    sessions: 0,
  };
  const currentMonth = monthlySeries[monthlySeries.length - 1] || {
    hours: 0,
    sessions: 0,
  };

  const completedTasks = allTasks.filter((t) => t.status === 'Completed');
  const inProgressTasks = allTasks.filter((t) => t.status === 'In Progress');
  const notStartedTasks = allTasks.filter((t) => t.status === 'Not Started');
  const pendingTasks = allTasks
    .filter((t) => t.status !== 'Completed')
    .slice()
    .sort((a, b) => (a.deadline < b.deadline ? -1 : 1));

  const skillAnalytics = skills.map((skill) => {
    const skillTasks = allTasks.filter((t) => t.skill_id === skill.id);
    const done = skillTasks.filter((t) => t.status === 'Completed').length;
    const total = skillTasks.length;
    const progress = total > 0 ? Math.round((done / total) * 100) : 0;
    const minutes = dailyLogs
      .filter((l) => l.skill_id === skill.id)
      .reduce((sum, l) => sum + Number(l.duration_minutes || 0), 0);

    return {
      id: skill.id,
      name: skill.name,
      category: skill.category,
      completedTasks: done,
      totalTasks: total,
      progress,
      minutes,
      hours: Number((minutes / 60).toFixed(1)),
    };
  });

  const consistency = computeConsistencyMetrics(dailyLogs, 30, referenceDate);
  const plansSummary = computeCompletedPlans(allPlans, allTasks, skills);
  const achievements = computeAchievements({
    skills,
    allPlans,
    allTasks,
    dailyLogs,
  });

  return {
    totalSessions,
    totalMinutes,
    totalHours,
    currentWeekHours: currentWeek.hours,
    currentWeekSessions: currentWeek.sessions,
    currentMonthHours: currentMonth.hours,
    currentMonthSessions: currentMonth.sessions,
    weeklySeries,
    monthlySeries,
    skillAnalytics,
    taskStats: {
      total: allTasks.length,
      completed: completedTasks.length,
      inProgress: inProgressTasks.length,
      notStarted: notStartedTasks.length,
    },
    completedTasksList: completedTasks,
    pendingTasksList: pendingTasks,
    consistency,
    completedPlans: plansSummary.completedPlans,
    totalPlans: plansSummary.totalPlans,
    achievements,
  };
}
