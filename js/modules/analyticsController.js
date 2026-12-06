import { qs, setText } from './dom.js';
import { appStore } from './state.js';
import {
  computeAnalyticsSnapshot,
  filterLearningHistory,
} from './analyticsMetrics.js';
import { formatDuration } from '../services/dailyLogService.js';
import { isValidHttpUrl } from '../utils/validators.js';

const TASK_STATUS_BADGE = {
  Completed: 'primary',
  'In Progress': 'gold',
  'Not Started': 'neutral',
};

function formatDate(dateString) {
  if (!dateString) return '—';
  const parsed = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateString;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function createBadge(text, variant) {
  const span = document.createElement('span');
  span.className = `badge badge--${variant}`;
  span.textContent = text;
  return span;
}

function createSafeLink(href, label) {
  if (!isValidHttpUrl(href)) return null;
  const link = document.createElement('a');
  link.className = 'log-link-pill';
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = label;
  return link;
}

/**
 * Wires Learning History & Analytics charts, consistency grid,
 * task breakdown tabs, completed plans, achievements, and history filters.
 */
export function initAnalyticsController() {
  const tabCompletedBtn = qs('#analytics-tab-completed');
  const tabPendingBtn = qs('#analytics-tab-pending');
  const historySkillSelect = qs('#analytics-history-skill');
  const historyFromInput = qs('#analytics-history-from');
  const historyToInput = qs('#analytics-history-to');
  const historyClearBtn = qs('#analytics-history-clear');

  let activeTaskTab = 'completed';

  function getSkillName(skillId) {
    const { skills } = appStore.getState();
    return skills.find((s) => s.id === skillId)?.name || 'Skill';
  }

  function renderHoursBarChart(containerEl, series, barColor, latestColor) {
    if (!containerEl) return;
    containerEl.innerHTML = '';

    const width = 480;
    const height = 210;
    const padLeft = 36;
    const padRight = 14;
    const padTop = 24;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const maxHours = Math.max(1, ...series.map((item) => item.hours));

    const svg = createSvgElement('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'chart-svg',
      role: 'img',
    });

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

      const label = createSvgElement('text', {
        x: padLeft - 6,
        y: y + 4,
        'text-anchor': 'end',
        class: 'chart-axis-text',
      });
      label.textContent = `${(maxHours * ratio).toFixed(1)}h`;
      svg.appendChild(label);
    }

    const slotW = plotW / Math.max(1, series.length);
    const barW = Math.min(34, slotW * 0.56);

    series.forEach((item, idx) => {
      const barH = Math.max(
        item.hours > 0 ? 4 : 0,
        (item.hours / maxHours) * plotH
      );
      const x = padLeft + idx * slotW + (slotW - barW) / 2;
      const y = padTop + plotH - barH;

      const bar = createSvgElement('rect', {
        x,
        y,
        width: barW,
        height: barH,
        rx: 6,
        fill: idx === series.length - 1 ? latestColor : barColor,
      });

      const title = createSvgElement('title');
      title.textContent = `${item.label}: ${item.hours} hrs (${item.sessions} sessions)`;
      bar.appendChild(title);
      svg.appendChild(bar);

      if (item.hours > 0) {
        const val = createSvgElement('text', {
          x: x + barW / 2,
          y: Math.max(12, y - 6),
          'text-anchor': 'middle',
          class: 'chart-value-text',
        });
        val.textContent = `${item.hours}h`;
        svg.appendChild(val);
      }

      const xText = createSvgElement('text', {
        x: x + barW / 2,
        y: height - 8,
        'text-anchor': 'middle',
        class: 'chart-axis-text',
      });
      xText.textContent = item.label;
      svg.appendChild(xText);
    });

    containerEl.appendChild(svg);
  }

  function renderTaskDonut(taskStats) {
    const donutEl = qs('#analytics-task-donut');
    const legendEl = qs('#analytics-task-legend');
    if (!donutEl || !legendEl) return;

    donutEl.innerHTML = '';
    legendEl.innerHTML = '';

    const size = 152;
    const cx = size / 2;
    const cy = size / 2;
    const radius = 54;
    const circumference = 2 * Math.PI * radius;

    const svg = createSvgElement('svg', {
      width: size,
      height: size,
      viewBox: `0 0 ${size} ${size}`,
      role: 'img',
      'aria-label': 'Task completion distribution donut chart',
    });

    // Base ring
    svg.appendChild(
      createSvgElement('circle', {
        cx,
        cy,
        r: radius,
        fill: 'none',
        stroke: '#EFE8DC',
        'stroke-width': 18,
      })
    );

    if (taskStats.total > 0) {
      const segments = [
        { count: taskStats.completed, color: '#6D4835' },
        { count: taskStats.inProgress, color: '#907346' },
      ];

      let cumulativeOffset = 0;
      for (const seg of segments) {
        if (seg.count <= 0) continue;
        const fraction = seg.count / taskStats.total;
        const dashLength = fraction * circumference;
        svg.appendChild(
          createSvgElement('circle', {
            cx,
            cy,
            r: radius,
            fill: 'none',
            stroke: seg.color,
            'stroke-width': 18,
            'stroke-dasharray': `${dashLength} ${circumference}`,
            'stroke-dashoffset': -cumulativeOffset,
            transform: `rotate(-90 ${cx} ${cy})`,
          })
        );
        cumulativeOffset += dashLength;
      }
    }

    const pct =
      taskStats.total > 0
        ? Math.round((taskStats.completed / taskStats.total) * 100)
        : 0;

    const centerVal = createSvgElement('text', {
      x: cx,
      y: cy + 2,
      'text-anchor': 'middle',
      class: 'chart-value-text',
    });
    centerVal.textContent = `${pct}%`;

    const centerSub = createSvgElement('text', {
      x: cx,
      y: cy + 16,
      'text-anchor': 'middle',
      class: 'chart-axis-text',
    });
    centerSub.textContent = `${taskStats.completed}/${taskStats.total}`;

    svg.append(centerVal, centerSub);
    donutEl.appendChild(svg);

    const legendItems = [
      { label: 'Completed', count: taskStats.completed, cls: 'primary' },
      { label: 'In Progress', count: taskStats.inProgress, cls: 'gold' },
      { label: 'Not Started', count: taskStats.notStarted, cls: 'cream' },
    ];

    for (const item of legendItems) {
      const row = document.createElement('div');
      row.className = 'donut-legend__row';

      const lbl = document.createElement('span');
      lbl.className = 'donut-legend__label';
      const swatch = document.createElement('span');
      swatch.className = `legend-swatch legend-swatch--${item.cls}`;
      const text = document.createElement('span');
      text.textContent = item.label;
      lbl.append(swatch, text);

      const val = document.createElement('strong');
      val.textContent = String(item.count);

      row.append(lbl, val);
      legendEl.appendChild(row);
    }
  }

  function renderSkillProgress(skillAnalytics) {
    const container = qs('#analytics-skill-progress');
    const emptyEl = qs('#analytics-skill-empty');
    if (!container || !emptyEl) return;

    container.innerHTML = '';
    if (skillAnalytics.length === 0) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    for (const item of skillAnalytics) {
      const row = document.createElement('div');
      row.className = 'skill-chart-row';

      const head = document.createElement('div');
      head.className = 'skill-chart-row__head';

      const name = document.createElement('span');
      name.className = 'skill-chart-row__name';
      name.textContent = item.name;

      const meta = document.createElement('span');
      meta.className = 'skill-chart-row__meta';
      meta.textContent = `${item.progress}% (${item.completedTasks}/${item.totalTasks} tasks) · ${item.hours}h logged`;

      head.append(name, meta);

      const track = document.createElement('div');
      track.className = 'progress__track';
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

  function renderConsistency(consistency) {
    const grid = qs('#analytics-consistency-grid');
    if (!grid) return;

    setText(
      qs('#analytics-consistency-summary'),
      `${consistency.activeDaysInWindow} active day(s) in the last ${consistency.daysWindow} days`
    );
    setText(
      qs('#analytics-longest-streak'),
      `Best streak: ${consistency.longestStreak} day${consistency.longestStreak === 1 ? '' : 's'}`
    );

    grid.innerHTML = '';
    for (const cell of consistency.cells) {
      const el = document.createElement('div');
      el.className = 'consistency-cell';
      if (cell.intensity !== 'none') {
        el.classList.add(`consistency-cell--${cell.intensity}`);
      }
      el.textContent = String(cell.dayNumber);
      el.title = `${cell.date}: ${formatDuration(cell.minutes)}`;
      grid.appendChild(el);
    }
  }

  function renderAchievements(achievements) {
    const grid = qs('#analytics-achievements-grid');
    if (!grid) return;

    const unlockedCount = achievements.filter((a) => a.unlocked).length;
    setText(
      qs('#analytics-achievements-count'),
      `${unlockedCount} / ${achievements.length} Unlocked`
    );

    grid.innerHTML = '';
    for (const item of achievements) {
      const card = document.createElement('article');
      card.className = 'achievement-card';
      if (item.unlocked) card.classList.add('achievement-card--unlocked');

      const top = document.createElement('div');
      top.className = 'achievement-card__top';

      const title = document.createElement('h4');
      title.className = 'achievement-card__title';
      title.textContent = item.title;

      const badge = createBadge(
        item.unlocked ? 'Unlocked' : 'Locked',
        item.unlocked ? 'gold' : 'neutral'
      );

      top.append(title, badge);

      const desc = document.createElement('p');
      desc.className = 'achievement-card__desc';
      desc.textContent = item.description;

      const progress = document.createElement('div');
      progress.className = 'achievement-card__progress';
      progress.textContent = item.progressLabel;

      card.append(top, desc, progress);
      grid.appendChild(card);
    }
  }

  function renderTaskBreakdown(snapshot) {
    const listEl = qs('#analytics-tasks-list');
    const emptyEl = qs('#analytics-tasks-empty');
    if (!listEl || !emptyEl) return;

    setText(
      tabCompletedBtn,
      `Completed (${snapshot.completedTasksList.length})`
    );
    setText(tabPendingBtn, `Pending (${snapshot.pendingTasksList.length})`);

    tabCompletedBtn?.classList.toggle(
      'is-active',
      activeTaskTab === 'completed'
    );
    tabCompletedBtn?.setAttribute(
      'aria-selected',
      String(activeTaskTab === 'completed')
    );
    tabPendingBtn?.classList.toggle('is-active', activeTaskTab === 'pending');
    tabPendingBtn?.setAttribute(
      'aria-selected',
      String(activeTaskTab === 'pending')
    );

    const tasks =
      activeTaskTab === 'completed'
        ? snapshot.completedTasksList
        : snapshot.pendingTasksList;

    listEl.innerHTML = '';
    if (tasks.length === 0) {
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    for (const task of tasks.slice(0, 12)) {
      const li = document.createElement('li');
      li.className = 'item-list__row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = task.title;

      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = `${getSkillName(task.skill_id)} · Week ${task.week_number} · Due ${formatDate(task.deadline)}`;

      info.append(title, meta);

      const badge = createBadge(
        task.status,
        TASK_STATUS_BADGE[task.status] || 'neutral'
      );

      li.append(info, badge);
      listEl.appendChild(li);
    }
  }

  function renderCompletedPlans(completedPlans) {
    const listEl = qs('#analytics-completed-plans-list');
    const emptyEl = qs('#analytics-plans-empty');
    if (!listEl || !emptyEl) return;

    listEl.innerHTML = '';
    if (completedPlans.length === 0) {
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    for (const plan of completedPlans) {
      const li = document.createElement('li');
      li.className = 'item-list__row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = plan.title;

      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = `${plan.skillName} · ${plan.completedTasks}/${plan.totalTasks} tasks completed`;

      info.append(title, meta);

      const badge = createBadge('100% Complete', 'gold');
      li.append(info, badge);
      listEl.appendChild(li);
    }
  }

  function syncHistorySkillDropdown(skills) {
    if (!historySkillSelect) return;
    const prev = historySkillSelect.value || 'all';
    historySkillSelect.innerHTML = '';

    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'All Skills';
    historySkillSelect.appendChild(allOpt);

    for (const skill of skills) {
      const opt = document.createElement('option');
      opt.value = skill.id;
      opt.textContent = skill.name;
      historySkillSelect.appendChild(opt);
    }

    historySkillSelect.value =
      prev === 'all' || skills.some((s) => s.id === prev) ? prev : 'all';
  }

  function renderHistoryList(dailyLogs) {
    const listEl = qs('#analytics-history-list');
    const emptyEl = qs('#analytics-history-empty');
    if (!listEl || !emptyEl) return;

    const filtered = filterLearningHistory(dailyLogs, {
      skillId: historySkillSelect?.value || 'all',
      fromDate: historyFromInput?.value || '',
      toDate: historyToInput?.value || '',
    });

    setText(
      qs('#analytics-history-count'),
      `${filtered.length} record${filtered.length === 1 ? '' : 's'}`
    );

    listEl.innerHTML = '';
    if (filtered.length === 0) {
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    for (const log of filtered) {
      const card = document.createElement('article');
      card.className = 'log-card';

      const top = document.createElement('div');
      top.className = 'log-card__top';

      const titleWrap = document.createElement('div');
      const title = document.createElement('h4');
      title.className = 'log-card__title';
      title.textContent = log.topic_learned;

      const meta = document.createElement('div');
      meta.className = 'log-card__meta';
      meta.textContent = `${formatDate(log.log_date)} · ${formatDuration(log.duration_minutes)}`;
      titleWrap.append(title, meta);

      const badges = document.createElement('div');
      badges.className = 'btn-group';
      badges.appendChild(createBadge(getSkillName(log.skill_id), 'cream'));
      badges.appendChild(
        createBadge(
          log.task_status,
          TASK_STATUS_BADGE[log.task_status] || 'neutral'
        )
      );

      top.append(titleWrap, badges);
      card.appendChild(top);

      const summary = document.createElement('p');
      summary.className = 'log-card__summary';
      summary.textContent = log.summary;
      card.appendChild(summary);

      if (log.difficulties) {
        const diff = document.createElement('div');
        diff.className = 'log-card__difficulties';
        diff.textContent = `Difficulties faced: ${log.difficulties}`;
        card.appendChild(diff);
      }

      const resourceLink = createSafeLink(log.resource_url, 'Resource Link');
      const evidenceLink = createSafeLink(log.evidence_url, 'Project / GitHub Evidence');
      if (resourceLink || evidenceLink) {
        const links = document.createElement('div');
        links.className = 'log-card__links';
        if (resourceLink) links.appendChild(resourceLink);
        if (evidenceLink) links.appendChild(evidenceLink);
        card.appendChild(links);
      }

      listEl.appendChild(card);
    }
  }

  function renderAnalytics() {
    const { skills, allPlans, allTasks, dailyLogs } = appStore.getState();
    const snapshot = computeAnalyticsSnapshot({
      skills,
      allPlans,
      allTasks,
      dailyLogs,
    });

    setText(qs('#analytics-total-hours'), `${snapshot.totalHours.toFixed(1)} hrs`);
    setText(
      qs('#analytics-total-sessions'),
      `${snapshot.totalSessions} session${snapshot.totalSessions === 1 ? '' : 's'} logged`
    );

    setText(
      qs('#analytics-weekly-hours'),
      `${snapshot.currentWeekHours.toFixed(1)} hrs`
    );
    setText(
      qs('#analytics-weekly-sessions'),
      `${snapshot.currentWeekSessions} session${snapshot.currentWeekSessions === 1 ? '' : 's'} this week`
    );

    setText(
      qs('#analytics-monthly-hours'),
      `${snapshot.currentMonthHours.toFixed(1)} hrs`
    );
    setText(
      qs('#analytics-monthly-sessions'),
      `${snapshot.currentMonthSessions} session${snapshot.currentMonthSessions === 1 ? '' : 's'} this month`
    );

    setText(
      qs('#analytics-completed-plans'),
      String(snapshot.completedPlans.length)
    );
    setText(
      qs('#analytics-plans-meta'),
      `of ${snapshot.totalPlans} 12-week plan${snapshot.totalPlans === 1 ? '' : 's'}`
    );

    setText(
      qs('#analytics-active-days'),
      `${snapshot.consistency.activeDaysInWindow} / ${snapshot.consistency.daysWindow}`
    );
    setText(
      qs('#analytics-streak-meta'),
      `Current streak: ${snapshot.consistency.currentStreak} day${snapshot.consistency.currentStreak === 1 ? '' : 's'}`
    );

    renderAchievements(snapshot.achievements);
    renderHoursBarChart(
      qs('#analytics-weekly-chart'),
      snapshot.weeklySeries,
      '#6D4835',
      '#907346'
    );
    renderHoursBarChart(
      qs('#analytics-monthly-chart'),
      snapshot.monthlySeries,
      '#916E60',
      '#6D431F'
    );
    renderSkillProgress(snapshot.skillAnalytics);
    renderTaskDonut(snapshot.taskStats);
    renderConsistency(snapshot.consistency);
    renderTaskBreakdown(snapshot);
    renderCompletedPlans(snapshot.completedPlans);

    syncHistorySkillDropdown(skills);
    renderHistoryList(dailyLogs);
  }

  tabCompletedBtn?.addEventListener('click', () => {
    activeTaskTab = 'completed';
    renderAnalytics();
  });

  tabPendingBtn?.addEventListener('click', () => {
    activeTaskTab = 'pending';
    renderAnalytics();
  });

  historySkillSelect?.addEventListener('change', () => {
    renderHistoryList(appStore.getState().dailyLogs);
  });

  historyFromInput?.addEventListener('change', () => {
    renderHistoryList(appStore.getState().dailyLogs);
  });

  historyToInput?.addEventListener('change', () => {
    renderHistoryList(appStore.getState().dailyLogs);
  });

  historyClearBtn?.addEventListener('click', () => {
    if (historySkillSelect) historySkillSelect.value = 'all';
    if (historyFromInput) historyFromInput.value = '';
    if (historyToInput) historyToInput.value = '';
    renderHistoryList(appStore.getState().dailyLogs);
  });

  return {
    renderAnalytics,
  };
}
