import { qs, setBadge, setText } from './dom.js';
import { appStore } from './state.js';
import { computeDashboardMetrics } from './dashboardMetrics.js';
import { formatDuration } from '../services/dailyLogService.js';

const REALTIME_BADGE_BY_STATUS = {
  connected: { text: 'Realtime: Live', variant: 'primary' },
  connecting: { text: 'Realtime: Connecting...', variant: 'gold' },
  error: { text: 'Realtime: Reconnecting', variant: 'neutral' },
  disconnected: { text: 'Realtime: Offline', variant: 'neutral' },
};

const PRIORITY_BADGE_VARIANT = {
  High: 'gold',
  Medium: 'primary',
  Low: 'cream',
};

function formatDate(dateString) {
  if (!dateString) return '—';
  const parsed = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateString;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Renders the Live Dashboard (KPIs, SVG Charts, Activities, Deadlines, Timeline)
 * and Realtime connection state.
 */
export function initDashboardController({ onOpenPlannerWeek } = {}) {
  function getSkillName(skillId) {
    const { skills } = appStore.getState();
    return skills.find((s) => s.id === skillId)?.name || 'Skill';
  }

  function renderWeeklyChart(weeklyActivity) {
    const container = qs('#dashboard-weekly-chart');
    if (!container) return;
    container.innerHTML = '';

    const width = 480;
    const height = 210;
    const padLeft = 34;
    const padRight = 14;
    const padTop = 24;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const maxMinutes = Math.max(
      60,
      ...weeklyActivity.map((d) => d.minutes)
    );

    const svg = createSvgElement('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'chart-svg',
      role: 'img',
      'aria-label': 'Weekly learning activity bar chart for the past 7 days',
    });

    // Horizontal reference grid lines (0%, 50%, 100%)
    for (const ratio of [0, 0.5, 1]) {
      const y = padTop + plotH * (1 - ratio);
      svg.appendChild(
        createSvgElement('line', {
          x1: padLeft,
          y1: y,
          x2: width - padRight,
          y2: y,
          class: 'chart-grid-line',
        })
      );

      const labelHrs = ((maxMinutes * ratio) / 60).toFixed(1);
      const axisText = createSvgElement('text', {
        x: padLeft - 6,
        y: y + 4,
        'text-anchor': 'end',
        class: 'chart-axis-text',
      });
      axisText.textContent = `${labelHrs}h`;
      svg.appendChild(axisText);
    }

    const slotW = plotW / weeklyActivity.length;
    const barW = Math.min(34, slotW * 0.54);

    weeklyActivity.forEach((day, idx) => {
      const barH = Math.max(
        day.minutes > 0 ? 4 : 0,
        (day.minutes / maxMinutes) * plotH
      );
      const x = padLeft + idx * slotW + (slotW - barW) / 2;
      const y = padTop + plotH - barH;

      const bar = createSvgElement('rect', {
        x,
        y,
        width: barW,
        height: barH,
        rx: 6,
        fill: idx === weeklyActivity.length - 1 ? '#907346' : '#6D4835',
      });
      const titleEl = createSvgElement('title');
      titleEl.textContent = `${day.date}: ${formatDuration(day.minutes)}`;
      bar.appendChild(titleEl);
      svg.appendChild(bar);

      if (day.minutes > 0) {
        const valText = createSvgElement('text', {
          x: x + barW / 2,
          y: Math.max(12, y - 6),
          'text-anchor': 'middle',
          class: 'chart-value-text',
        });
        valText.textContent = formatDuration(day.minutes);
        svg.appendChild(valText);
      }

      const dayText = createSvgElement('text', {
        x: x + barW / 2,
        y: height - 8,
        'text-anchor': 'middle',
        class: 'chart-axis-text',
      });
      dayText.textContent = day.label;
      svg.appendChild(dayText);
    });

    container.appendChild(svg);
  }

  function renderSkillProgressChart(skillProgressList) {
    const container = qs('#dashboard-skill-chart');
    const emptyEl = qs('#dashboard-skill-chart-empty');
    if (!container || !emptyEl) return;

    container.innerHTML = '';

    if (skillProgressList.length === 0) {
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;

    for (const item of skillProgressList) {
      const row = document.createElement('div');
      row.className = 'skill-chart-row';

      const head = document.createElement('div');
      head.className = 'skill-chart-row__head';

      const name = document.createElement('span');
      name.className = 'skill-chart-row__name';
      name.textContent = `${item.name} (${item.category})`;

      const meta = document.createElement('span');
      meta.className = 'skill-chart-row__meta';
      meta.textContent =
        item.totalTasks > 0
          ? `${item.completedTasks}/${item.totalTasks} tasks · ${item.progress}%`
          : '0 tasks · 0%';

      head.append(name, meta);

      const track = document.createElement('div');
      track.className = 'progress__track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-valuenow', String(item.progress));
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');

      const fill = document.createElement('div');
      fill.className =
        item.progress === 100
          ? 'progress__fill progress__fill--gold'
          : 'progress__fill';
      fill.style.width = `${item.progress}%`;

      track.appendChild(fill);
      row.append(head, track);
      container.appendChild(row);
    }
  }

  function renderRecentActivities(recentActivities) {
    const listEl = qs('#dashboard-recent-logs');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (recentActivities.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      const msg = document.createElement('div');
      msg.className = 'table-cell-sub';
      msg.textContent = 'No daily learning records logged yet.';
      li.appendChild(msg);
      listEl.appendChild(li);
      return;
    }

    for (const log of recentActivities) {
      const li = document.createElement('li');
      li.className = 'item-list__row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = log.topic_learned;

      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = `${getSkillName(log.skill_id)} · ${formatDuration(log.duration_minutes)}`;
      info.append(title, meta);

      const aside = document.createElement('span');
      aside.className = 'item-list__aside';
      aside.textContent = formatDate(log.log_date);

      li.append(info, aside);
      listEl.appendChild(li);
    }
  }

  function renderUpcomingDeadlines(upcomingDeadlines) {
    const container = qs('#dashboard-upcoming-deadlines');
    const emptyEl = qs('#dashboard-upcoming-empty');
    if (!container || !emptyEl) return;

    container.innerHTML = '';

    if (upcomingDeadlines.length === 0) {
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;

    for (const task of upcomingDeadlines) {
      const row = document.createElement('div');
      row.className = 'upcoming-item';

      const top = document.createElement('div');
      top.className = 'upcoming-item__top';

      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'skill-card__title-btn';
      titleBtn.textContent = task.title;
      titleBtn.addEventListener('click', () => {
        onOpenPlannerWeek?.(task.skill_id, task.week_number);
      });

      const badge = document.createElement('span');
      badge.className = `badge badge--${PRIORITY_BADGE_VARIANT[task.priority] || 'neutral'}`;
      badge.textContent = task.priority;

      top.append(titleBtn, badge);

      const meta = document.createElement('div');
      meta.className = 'task-card__meta';
      meta.textContent = `${getSkillName(task.skill_id)} · Week ${task.week_number} · Due ${formatDate(task.deadline)} · ${task.status}`;

      row.append(top, meta);
      container.appendChild(row);
    }
  }

  function renderTimeline(timelineWeeks) {
    const grid = qs('#dashboard-timeline-grid');
    if (!grid) return;
    grid.innerHTML = '';

    for (const week of timelineWeeks) {
      const card = document.createElement('div');
      card.className = 'week-card';
      if (week.total > 0 && week.completed === week.total) {
        card.classList.add('week-card--complete');
      }

      const top = document.createElement('div');
      top.className = 'week-card__top';

      const num = document.createElement('span');
      num.className = 'week-card__num';
      num.textContent = `Week ${week.weekNumber}`;

      const count = document.createElement('span');
      count.className = 'week-card__count';
      count.textContent = `${week.completed}/${week.total}`;

      top.append(num, count);

      const meta = document.createElement('span');
      meta.className = 'week-card__meta';
      meta.textContent =
        week.total > 0 ? `${week.percentage}% complete` : 'No tasks yet';

      const miniBar = document.createElement('div');
      miniBar.className = 'week-mini-bar';
      const miniFill = document.createElement('div');
      miniFill.className = 'week-mini-bar__fill';
      miniFill.style.width = `${week.percentage}%`;
      miniBar.appendChild(miniFill);

      card.append(top, meta, miniBar);
      grid.appendChild(card);
    }
  }

  function renderCurrentPlansList(allPlans, allTasks) {
    const listEl = qs('#dashboard-active-plans-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (allPlans.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      const msg = document.createElement('div');
      msg.className = 'table-cell-sub';
      msg.textContent = 'No learning plans created yet.';
      li.appendChild(msg);
      listEl.appendChild(li);
      return;
    }

    for (const plan of allPlans.slice(0, 4)) {
      const planTasks = allTasks.filter((t) => t.plan_id === plan.id);
      const completed = planTasks.filter((t) => t.status === 'Completed').length;
      const pct =
        planTasks.length > 0 ? Math.round((completed / planTasks.length) * 100) : 0;

      const li = document.createElement('li');
      li.className = 'item-list__row';

      const info = document.createElement('div');
      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'skill-card__title-btn';
      titleBtn.style.fontSize = '0.875rem';
      titleBtn.textContent = plan.title;
      titleBtn.addEventListener('click', () => {
        onOpenPlannerWeek?.(plan.skill_id, 1);
      });

      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = `${getSkillName(plan.skill_id)} · ${completed}/${planTasks.length} tasks`;
      info.append(titleBtn, meta);

      const aside = document.createElement('span');
      aside.className = 'badge badge--primary';
      aside.textContent = `${pct}%`;

      li.append(info, aside);
      listEl.appendChild(li);
    }
  }

  function renderRecentSkillUpdates(skills) {
    const listEl = qs('#dashboard-recent-skills-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (skills.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      const msg = document.createElement('div');
      msg.className = 'table-cell-sub';
      msg.textContent = 'No skills tracked yet.';
      li.appendChild(msg);
      listEl.appendChild(li);
      return;
    }

    const sorted = skills
      .slice()
      .sort((a, b) =>
        String(b.updated_at || b.created_at || '').localeCompare(
          String(a.updated_at || a.created_at || '')
        )
      )
      .slice(0, 4);

    for (const skill of sorted) {
      const li = document.createElement('li');
      li.className = 'item-list__row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = skill.name;

      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = `${skill.current_level} → ${skill.target_level} · ${skill.category}`;
      info.append(title, meta);

      const aside = document.createElement('span');
      aside.className =
        skill.status === 'completed' ? 'badge badge--gold' : 'badge badge--cream';
      aside.textContent = `${skill.progress_percentage ?? 0}%`;

      li.append(info, aside);
      listEl.appendChild(li);
    }
  }

  function renderDashboard() {
    const {
      skills,
      allPlans,
      allTasks,
      dailyLogs,
      profile,
      realtimeStatus,
    } = appStore.getState();

    const rtBadge = qs('#dashboard-realtime-badge');
    const rtConfig =
      REALTIME_BADGE_BY_STATUS[realtimeStatus] ||
      REALTIME_BADGE_BY_STATUS.disconnected;
    setBadge(rtBadge, rtConfig);

    const metrics = computeDashboardMetrics({
      skills,
      allPlans,
      allTasks,
      dailyLogs,
    });

    // 1–5 KPIs
    setText(qs('#kpi-total-skills'), String(metrics.totalSkills));
    setText(qs('#kpi-active-plans'), String(metrics.activePlansCount));
    setText(qs('#kpi-completed-tasks'), String(metrics.completedTasks));
    setText(
      qs('#kpi-tasks-meta'),
      `of ${metrics.totalTasks} total task${metrics.totalTasks === 1 ? '' : 's'}`
    );
    setText(qs('#kpi-total-hours'), `${metrics.totalLearningHours.toFixed(1)} hrs`);
    setText(qs('#kpi-overall-progress'), `${metrics.overallProgress}%`);
    setText(
      qs('#kpi-overall-progress-meta'),
      metrics.totalTasks > 0
        ? `${metrics.completedTasks} / ${metrics.totalTasks} tasks completed`
        : 'Add tasks to track progress'
    );

    // 6. Weekly Activity Chart & Weekly Focus Goal
    setText(
      qs('#dashboard-weekly-total-label'),
      `${metrics.weeklyHours.toFixed(1)} hrs this week`
    );
    renderWeeklyChart(metrics.weeklyActivity);

    const goalHours = Number(profile?.weekly_goal_hours ?? 5);
    const goalPct =
      goalHours > 0
        ? Math.min(100, Math.round((metrics.weeklyHours / goalHours) * 100))
        : 0;
    setText(
      qs('#dashboard-weekly-label'),
      `${metrics.weeklyHours.toFixed(1)} of ${goalHours.toFixed(1)} planned study hours`
    );
    setText(qs('#dashboard-weekly-percent'), `${goalPct}%`);
    const weeklyFill = qs('#dashboard-weekly-fill');
    if (weeklyFill) weeklyFill.style.width = `${goalPct}%`;

    // 7–10
    renderSkillProgressChart(metrics.skillProgressList);
    renderRecentActivities(metrics.recentActivities);
    renderCurrentPlansList(allPlans, allTasks);
    renderRecentSkillUpdates(skills);
    renderUpcomingDeadlines(metrics.upcomingDeadlines);
    renderTimeline(metrics.timelineWeeks);
  }

  return {
    renderDashboard,
  };
}
