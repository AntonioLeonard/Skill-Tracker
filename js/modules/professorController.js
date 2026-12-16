import {
  qs,
  qsa,
  setBadge,
  setButtonLoading,
  setText,
  showAlert,
  hideAlert,
  getInitials,
} from './dom.js';
import { appStore } from './state.js';
import {
  buildCompletedTasksList,
  buildDailyMonitoringFeed,
  buildDailyTimeBreakdown,
  buildOverallProgressBreakdown,
  buildProfessorPlansBreakdown,
  buildWeeklyReports,
  computeLearningHoursCharts,
  computeProfessorOverviewMetrics,
  filterLearningHistoryRecords,
} from './monitoringMetrics.js';
import { fetchProfessorMonitoringSnapshot } from '../services/professorService.js';
import { formatDuration } from '../services/dailyLogService.js';
import { isValidHttpUrl } from '../utils/validators.js';

const REALTIME_BADGE_BY_STATUS = {
  connected: { text: 'Realtime: Live', variant: 'primary' },
  connecting: { text: 'Realtime: Connecting...', variant: 'gold' },
  error: { text: 'Realtime: Reconnecting', variant: 'neutral' },
  disconnected: { text: 'Realtime: Offline', variant: 'neutral' },
};

const ROUTE_META = {
  '/professor': {
    title: 'Professor Monitoring Overview',
    subtitle: 'Read-only live view of learner skills, completed tasks, overall progress, and activities.',
  },
  '/professor/plans': {
    title: '12-Week Learning Plan Monitoring',
    subtitle: 'Inspect learning plans, creation dates, expandable weekly objectives, topics, and tasks.',
  },
  '/professor/daily': {
    title: 'Daily Learning & Searchable History',
    subtitle: 'Daily learning records, evidence links, and searchable historical activity filters.',
  },
  '/professor/weekly': {
    title: 'Weekly Report',
    subtitle: 'Week-by-week objectives, tasks completed/pending, and study hours.',
  },
  '/professor/analytics': {
    title: 'Learning Hours & Daily Time Analytics',
    subtitle: 'Daily time spent, weekly learning hours chart, and longitudinal study progress.',
  },
};

const STATUS_VARIANT = {
  Completed: 'gold',
  completed: 'gold',
  'In Progress': 'primary',
  in_progress: 'primary',
  'Not Started': 'neutral',
  not_started: 'neutral',
  paused: 'cream',
};

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(String(iso).length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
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

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function renderBarChart(containerEl, series, barColor, latestColor) {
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

  const maxHours = Math.max(1, ...series.map((s) => s.hours));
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
  const barW = Math.min(28, slotW * 0.58);

  series.forEach((item, idx) => {
    const barH = Math.max(item.hours > 0 ? 4 : 0, (item.hours / maxHours) * plotH);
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
    title.textContent = `${item.label}: ${item.hours} hrs`;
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

    const showLabel = series.length <= 8 || idx % 2 === 0 || idx === series.length - 1;
    if (showLabel) {
      const xText = createSvgElement('text', {
        x: x + barW / 2,
        y: height - 8,
        'text-anchor': 'middle',
        class: 'chart-axis-text',
      });
      xText.textContent = item.label;
      svg.appendChild(xText);
    }
  });

  containerEl.appendChild(svg);
}

/**
 * Wires the strictly read-only Professor Monitoring Dashboard.
 */
export function initProfessorController({ onLogout } = {}) {
  const alertEl = qs('#prof-alert');
  const refreshBtn = qs('#prof-refresh-btn');
  const logoutBtn = qs('#prof-logout-btn');

  // Filter controls
  const skillFilter = qs('#prof-skill-filter');
  const plansSkillFilter = qs('#prof-plans-skill-filter');
  const dailyDateFilter = qs('#prof-daily-date-filter');
  const dailySkillFilter = qs('#prof-daily-skill-filter');
  const dailyClearBtn = qs('#prof-daily-clear-btn');
  const weeklySkillFilter = qs('#prof-weekly-skill-filter');
  const weeklyWeekFilter = qs('#prof-weekly-week-filter');

  // Searchable Learning History filters (Module I)
  const historySearchInput = qs('#prof-history-search');
  const historyDateFilter = qs('#prof-history-date');
  const historySkillFilter = qs('#prof-history-skill');
  const historyWeekFilter = qs('#prof-history-week');
  const historyTypeFilter = qs('#prof-history-type');
  const historyClearBtn = qs('#prof-history-clear-btn');

  let refreshInFlight = null;
  let professorCalendarMonth = new Date();
  let professorCalendarSelectedDate = null;

  let refreshQueued = false;

  async function refreshSnapshot() {
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }

    refreshInFlight = (async () => {
      do {
        refreshQueued = false;
        hideAlert(alertEl);
        setButtonLoading(refreshBtn, true, 'Refreshing...', 'Refresh');
        const { professorSession, session } = appStore.getState();
        const { snapshot, error } = await fetchProfessorMonitoringSnapshot({
          professorToken: professorSession?.token || '',
          accessToken: session?.access_token || '',
        });
        setButtonLoading(refreshBtn, false, 'Refreshing...', 'Refresh');

        if (error || !snapshot) {
          showAlert(
            alertEl,
            error?.message || 'Unable to load monitoring snapshot.',
            'error'
          );
          return;
        }

        appStore.setState({ professorSnapshot: snapshot });
        renderProfessorDashboard();
      } while (refreshQueued);
    })();

    try {
      await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  }

  function syncSkillFilters(skills) {
    for (const selectEl of [
      skillFilter,
      plansSkillFilter,
      dailySkillFilter,
      weeklySkillFilter,
      historySkillFilter,
    ]) {
      if (!selectEl) continue;
      const prev = selectEl.value || 'all';
      selectEl.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Skills';
      selectEl.appendChild(allOpt);

      for (const s of skills) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        selectEl.appendChild(opt);
      }

      selectEl.value =
        prev === 'all' || skills.some((s) => s.id === prev) ? prev : 'all';
    }
  }

  function renderSkillsTable(skills) {
    const tbody = qs('#prof-skills-tbody');
    const emptyEl = qs('#prof-skills-empty');
    const tableWrap = qs('#prof-skills-table-wrap');
    if (!tbody || !emptyEl || !tableWrap) return;

    const filterId = skillFilter?.value || 'all';
    const visible =
      filterId === 'all' ? skills : skills.filter((s) => s.id === filterId);

    tbody.innerHTML = '';
    if (visible.length === 0) {
      emptyEl.hidden = false;
      tableWrap.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    tableWrap.hidden = false;

    for (const s of visible) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.className = 'table-cell-title';
      tdName.textContent = s.name;
      const tdCat = document.createElement('td');
      tdCat.textContent = s.category;
      const tdCur = document.createElement('td');
      tdCur.textContent = s.current_level;
      const tdTar = document.createElement('td');
      tdTar.textContent = s.target_level;
      const tdStat = document.createElement('td');
      tdStat.appendChild(
        createBadge(s.status, STATUS_VARIANT[s.status] || 'neutral')
      );
      const tdProg = document.createElement('td');
      tdProg.textContent = `${s.progress_percentage ?? 0}%`;
      tr.append(tdName, tdCat, tdCur, tdTar, tdStat, tdProg);
      tbody.appendChild(tr);
    }
  }

  function renderCompletedTasksTable(snapshot) {
    const tbody = qs('#prof-completed-tasks-tbody');
    const emptyEl = qs('#prof-completed-tasks-empty');
    const wrapEl = qs('#prof-completed-tasks-wrap');
    if (!tbody || !emptyEl || !wrapEl) return;

    const completed = buildCompletedTasksList(snapshot);
    tbody.innerHTML = '';

    if (completed.length === 0) {
      emptyEl.hidden = false;
      wrapEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    wrapEl.hidden = false;

    for (const t of completed) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.className = 'table-cell-title';
      tdName.textContent = t.title;
      const tdSkill = document.createElement('td');
      tdSkill.textContent = t.skillName;
      const tdWeek = document.createElement('td');
      tdWeek.textContent = `Week ${t.week_number}`;
      const tdDate = document.createElement('td');
      tdDate.textContent = formatDate(t.completionDate);
      const tdStatus = document.createElement('td');
      tdStatus.appendChild(createBadge('Completed', 'gold'));
      tr.append(tdName, tdSkill, tdWeek, tdDate, tdStatus);
      tbody.appendChild(tr);
    }
  }

  function renderOverallProgressBreakdown(snapshot) {
    const taskBadge = qs('#prof-overall-task-badge');
    const skillList = qs('#prof-skill-progress-list');
    const planList = qs('#prof-plan-progress-list');
    if (!skillList || !planList) return;

    const breakdown = buildOverallProgressBreakdown(snapshot);
    setText(taskBadge, `Task Completion: ${breakdown.taskCompletionPercentage}%`);

    skillList.innerHTML = '';
    if (breakdown.skillProgress.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      li.textContent = 'No skills recorded yet.';
      skillList.appendChild(li);
    } else {
      for (const s of breakdown.skillProgress) {
        const li = document.createElement('li');
        li.className = 'item-list__row';
        const info = document.createElement('div');
        const t = document.createElement('div');
        t.className = 'item-list__title';
        t.textContent = s.name;
        const m = document.createElement('div');
        m.className = 'item-list__meta';
        m.textContent = `${s.category} · ${s.completedTasks}/${s.totalTasks} tasks`;
        info.append(t, m);
        li.append(info, createBadge(`${s.progressPercentage}%`, 'primary'));
        skillList.appendChild(li);
      }
    }

    planList.innerHTML = '';
    if (breakdown.planProgress.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      li.textContent = 'No learning plans created yet.';
      planList.appendChild(li);
    } else {
      for (const p of breakdown.planProgress) {
        const li = document.createElement('li');
        li.className = 'item-list__row';
        const info = document.createElement('div');
        const t = document.createElement('div');
        t.className = 'item-list__title';
        t.textContent = p.title;
        const m = document.createElement('div');
        m.className = 'item-list__meta';
        m.textContent = `${p.skillName} · ${p.completedWeeks}/12 weeks · ${p.completedTasks}/${p.totalTasks} tasks`;
        info.append(t, m);
        li.append(info, createBadge(`${p.overallProgress}%`, 'gold'));
        planList.appendChild(li);
      }
    }
  }

  function renderRecentActivities(snapshot) {
    const listEl = qs('#prof-recent-activities');
    if (!listEl) return;
    listEl.innerHTML = '';

    const events = snapshot?.activities || [];
    if (events.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      const msg = document.createElement('div');
      msg.className = 'table-cell-sub';
      msg.textContent = 'No recent learning activities recorded yet.';
      li.appendChild(msg);
      listEl.appendChild(li);
      return;
    }

    for (const ev of events.slice(0, 20)) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = ev.event_description;
      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = ev.event_type;
      info.append(title, meta);

      const aside = document.createElement('span');
      aside.className = 'item-list__aside';
      aside.textContent = formatDate(ev.created_at);

      li.append(info, aside);
      listEl.appendChild(li);
    }
  }

  function renderPlansMonitoring(snapshot) {
    const container = qs('#prof-plans-container');
    const emptyEl = qs('#prof-plans-empty');
    if (!container || !emptyEl) return;

    const filterId = plansSkillFilter?.value || 'all';
    const plansData = buildProfessorPlansBreakdown(snapshot).filter(
      (p) => filterId === 'all' || p.skillId === filterId
    );

    container.innerHTML = '';
    if (plansData.length === 0) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    for (const plan of plansData) {
      const card = document.createElement('article');
      card.className = 'card stack-md';

      const header = document.createElement('div');
      header.className = 'card__header';
      const titleWrap = document.createElement('div');
      const h = document.createElement('h3');
      h.className = 'card__title';
      h.textContent = `${plan.title} (${plan.skillName})`;
      const sub = document.createElement('p');
      sub.className = 'card__subtitle';
      sub.textContent = `Created: ${formatDate(plan.createdAt)} · Start: ${formatDate(plan.startDate)} · Target: ${formatDate(plan.targetDate)}`;
      titleWrap.append(h, sub);
      header.append(titleWrap, createBadge(`${plan.overallProgress}% Progress`, 'primary'));
      card.appendChild(header);

      const statsRow = document.createElement('div');
      statsRow.className = 'plan-overview-grid';
      const statPairs = [
        ['Total Weeks Created', String(plan.totalWeeks)],
        ['Completed Weeks', String(plan.completedWeeks)],
        ['Pending Weeks', String(plan.pendingWeeks)],
        ['Overall Progress', `${plan.overallProgress}% (${plan.completedTasks}/${plan.totalTasks} tasks)`],
      ];
      for (const [lbl, val] of statPairs) {
        const box = document.createElement('div');
        box.className = 'plan-overview-stat';
        const l = document.createElement('span');
        l.className = 'skill-meta-item__label';
        l.textContent = lbl;
        const v = document.createElement('span');
        v.className = 'skill-meta-item__value';
        v.textContent = val;
        box.append(l, v);
        statsRow.appendChild(box);
      }
      card.appendChild(statsRow);

      const weeksList = document.createElement('div');
      weeksList.className = 'roadmap-weeks-list';

      for (const w of plan.weeks) {
        const details = document.createElement('details');
        details.className = 'roadmap-week';

        const summary = document.createElement('summary');
        summary.className = 'roadmap-week__summary';

        const left = document.createElement('div');
        left.className = 'roadmap-week__title-group';
        const wt = document.createElement('span');
        wt.className = 'roadmap-week__title';
        wt.textContent = `Week ${w.weekNumber} — ${w.title}`;
        const wm = document.createElement('span');
        wm.className = 'roadmap-week__meta';
        wm.textContent = `${w.completedCount} completed · ${w.pendingCount} pending · ${w.percentage}%`;
        left.append(wt, wm);

        const right = document.createElement('div');
        right.className = 'roadmap-week__right';
        right.appendChild(
          createBadge(w.status, STATUS_VARIANT[w.status] || 'neutral')
        );
        summary.append(left, right);
        details.appendChild(summary);

        const body = document.createElement('div');
        body.className = 'roadmap-week__body';

        const obj = document.createElement('p');
        obj.className = 'table-cell-sub';
        obj.textContent = `Weekly Objective: ${w.objective || 'No weekly objective recorded yet.'}`;
        body.appendChild(obj);

        if (w.topics.length > 0) {
          const topicsRow = document.createElement('div');
          topicsRow.className = 'topic-list';
          for (const t of w.topics) {
            topicsRow.appendChild(createBadge(t, 'cream'));
          }
          body.appendChild(topicsRow);
        }

        if (w.tasks.length > 0) {
          const taskList = document.createElement('div');
          taskList.className = 'daily-task-list';
          for (const task of w.tasks) {
            const row = document.createElement('div');
            row.className = 'roadmap-week__task-row';
            const info = document.createElement('div');
            const tt = document.createElement('div');
            tt.className = 'daily-task-row__title';
            tt.textContent = task.title;
            const tm = document.createElement('div');
            tm.className = 'daily-task-row__meta';
            tm.textContent = `Deadline: ${formatDate(task.deadline)} · ${task.priority} Priority`;
            info.append(tt, tm);
            row.append(
              info,
              createBadge(task.status, STATUS_VARIANT[task.status] || 'neutral')
            );
            taskList.appendChild(row);
          }
          body.appendChild(taskList);
        }

        details.appendChild(body);
        weeksList.appendChild(details);
      }

      card.appendChild(weeksList);
      container.appendChild(card);
    }
  }

  function renderDailyMonitoring(snapshot) {
    const listEl = qs('#prof-daily-list');
    const emptyEl = qs('#prof-daily-empty');
    if (!listEl || !emptyEl) return;

    const dateFilter = dailyDateFilter?.value || '';
    const skillId = dailySkillFilter?.value || 'all';
    if (dailyClearBtn) {
      dailyClearBtn.hidden = !(dateFilter || skillId !== 'all');
    }

    const feed = buildDailyMonitoringFeed({
      ...snapshot,
      dateFilter,
      skillFilter: skillId,
    });

    listEl.innerHTML = '';
    if (feed.length === 0) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    for (const log of feed) {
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
      badges.appendChild(createBadge(log.skillName, 'cream'));
      badges.appendChild(
        createBadge(log.task_status, STATUS_VARIANT[log.task_status] || 'neutral')
      );
      top.append(titleWrap, badges);
      card.appendChild(top);

      if (log.completedTasksOnDay.length > 0) {
        const doneLine = document.createElement('div');
        doneLine.className = 'table-cell-sub';
        doneLine.textContent = `Tasks completed that day: ${log.completedTasksOnDay.join(', ')}`;
        card.appendChild(doneLine);
      }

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
      const evidenceLink = createSafeLink(
        log.evidence_url,
        'Project / GitHub Evidence'
      );
      if (resourceLink || evidenceLink) {
        const linksRow = document.createElement('div');
        linksRow.className = 'log-card__links';
        if (resourceLink) linksRow.appendChild(resourceLink);
        if (evidenceLink) linksRow.appendChild(evidenceLink);
        card.appendChild(linksRow);
      }

      listEl.appendChild(card);
    }
  }

  function renderLearningHistory(snapshot) {
    const listEl = qs('#prof-history-list');
    const emptyEl = qs('#prof-history-empty');
    if (!listEl || !emptyEl) return;

    const search = historySearchInput?.value || '';
    const date = historyDateFilter?.value || '';
    const skillId = historySkillFilter?.value || 'all';
    const week = historyWeekFilter?.value || 'all';
    const activityType = historyTypeFilter?.value || 'all';

    if (historyClearBtn) {
      historyClearBtn.hidden = !(
        search ||
        date ||
        skillId !== 'all' ||
        week !== 'all' ||
        activityType !== 'all'
      );
    }

    const records = filterLearningHistoryRecords(snapshot, {
      search,
      date,
      skillId,
      week,
      activityType,
    });

    listEl.innerHTML = '';
    if (records.length === 0) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    for (const rec of records.slice(0, 80)) {
      const li = document.createElement('li');
      li.className = 'item-list__row';
      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = `${rec.activityLabel}: ${rec.title}`;
      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      const weekText = rec.weekNumber ? ` · Week ${rec.weekNumber}` : '';
      meta.textContent = `${rec.skillName}${weekText} · ${rec.description}`;
      info.append(title, meta);

      const aside = document.createElement('span');
      aside.className = 'item-list__aside';
      aside.textContent = formatDate(rec.date || rec.timestamp);
      li.append(info, aside);
      listEl.appendChild(li);
    }
  }

  function renderWeeklyReport(snapshot) {
    const tbody = qs('#prof-weekly-tbody');
    if (!tbody) return;
    const rows = buildWeeklyReports({
      ...snapshot,
      skillFilter: weeklySkillFilter?.value || 'all',
      weekFilter: weeklyWeekFilter?.value || 'all',
    });
    tbody.innerHTML = '';

    for (const r of rows) {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.className = 'table-cell-title';
      td1.textContent = `Week ${r.weekNumber}`;
      const td2 = document.createElement('td');
      td2.textContent = r.objectives;
      const td3 = document.createElement('td');
      td3.textContent = String(r.tasksCompleted);
      const td4 = document.createElement('td');
      td4.textContent = String(r.tasksPending);
      const td5 = document.createElement('td');
      td5.textContent = `${r.learningHours.toFixed(1)} hrs`;
      const td6 = document.createElement('td');
      td6.textContent = `${r.completionPercentage}%`;
      tr.append(td1, td2, td3, td4, td5, td6);
      tbody.appendChild(tr);
    }
  }

  function renderHoursAnalytics(snapshot) {
    const dailyLogs = snapshot?.dailyLogs || [];
    const charts = computeLearningHoursCharts(dailyLogs);
    setText(qs('#prof-hours-total'), `${charts.totalHours.toFixed(1)} hrs`);
    renderBarChart(
      qs('#prof-chart-daily'),
      charts.dailySeries,
      '#6D4835',
      '#907346'
    );
    renderBarChart(
      qs('#prof-chart-weekly'),
      charts.weeklySeries,
      '#6D4835',
      '#907346'
    );
    renderBarChart(
      qs('#prof-chart-monthly'),
      charts.monthlySeries,
      '#916E60',
      '#6D431F'
    );

    const dailyTimeTbody = qs('#prof-daily-time-tbody');
    if (dailyTimeTbody) {
      const rows = buildDailyTimeBreakdown(dailyLogs);
      dailyTimeTbody.innerHTML = '';
      if (rows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.className = 'table-cell-sub';
        td.textContent = 'No daily study time recorded yet.';
        tr.appendChild(td);
        dailyTimeTbody.appendChild(tr);
      } else {
        for (const row of rows) {
          const tr = document.createElement('tr');
          const td1 = document.createElement('td');
          td1.className = 'table-cell-title';
          td1.textContent = formatDate(row.date);
          const td2 = document.createElement('td');
          td2.textContent = formatDuration(row.totalMinutes);
          const td3 = document.createElement('td');
          td3.textContent = String(row.sessionsCount);
          const td4 = document.createElement('td');
          td4.textContent = `${row.totalHours.toFixed(1)} hrs`;
          tr.append(td1, td2, td3, td4);
          dailyTimeTbody.appendChild(tr);
        }
      }
    }
  }


  function professorLocalDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getProfessorCalendarRange() {
    const start = qs('#prof-calendar-start')?.value || '';
    const end = qs('#prof-calendar-end')?.value || '';
    const note = qs('#prof-calendar-range-note');
    if (start && end && start > end) {
      setText(note, 'Start date must be on or before the end date.');
      return { start, end, invalid: true };
    }
    setText(
      note,
      start || end
        ? `Showing learning records ${start || 'from the beginning'} to ${end || 'the latest date'}.`
        : 'Showing all recorded learning dates.'
    );
    return { start, end, invalid: false };
  }

  function professorLogsForDate(snapshot, dateKey) {
    const range = getProfessorCalendarRange();
    if (range.invalid) return [];
    return (snapshot?.dailyLogs || []).filter((log) => {
      if (log.log_date !== dateKey) return false;
      if (range.start && log.log_date < range.start) return false;
      if (range.end && log.log_date > range.end) return false;
      return true;
    });
  }

  function renderProfessorCalendarDetails(snapshot, dateKey) {
    const content = qs('#prof-calendar-modal-content');
    const title = qs('#prof-calendar-modal-title');
    if (!content || !title) return;

    content.replaceChildren();
    const learnerName = snapshot?.learner?.full_name || 'Monitored learner';
    const readableDate = new Date(`${dateKey}T00:00:00`).toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
    title.textContent = `${learnerName} · ${readableDate}`;

    const logs = professorLogsForDate(snapshot, dateKey);
    const summary = document.createElement('p');
    summary.className = 'table-cell-sub';
    summary.textContent = logs.length
      ? `${logs.length} saved learning update${logs.length === 1 ? '' : 's'} for this date.`
      : 'No learning update was recorded on this date.';
    content.appendChild(summary);

    for (const log of logs) {
      const item = document.createElement('article');
      item.className = 'prof-calendar-log';

      const top = document.createElement('div');
      top.className = 'prof-calendar-log__top';

      const topic = document.createElement('strong');
      topic.textContent = log.topic_learned || 'Learning session';

      const skill = (snapshot.skills || []).find((entry) => entry.id === log.skill_id);
      const skillBadge = createBadge(skill?.name || 'General learning', 'cream');
      top.append(topic, skillBadge);

      const details = document.createElement('dl');
      details.className = 'prof-calendar-log__details';

      const addDetail = (label, value) => {
        const wrapper = document.createElement('div');
        const term = document.createElement('dt');
        term.textContent = label;
        const description = document.createElement('dd');
        description.textContent = value || 'Not provided';
        wrapper.append(term, description);
        details.appendChild(wrapper);
      };

      addDetail('Duration', formatDuration(log.duration_minutes));
      addDetail('Task status', log.task_status || 'Not recorded');
      addDetail('Learning summary', log.summary || 'Not provided');
      addDetail('Difficulties', log.difficulties || 'None reported');

      if (log.task_id) {
        const task = (snapshot.tasks || []).find((entry) => entry.id === log.task_id);
        addDetail('Linked task', task ? task.title : 'Linked task record unavailable');
        if (task) addDetail('Task completion', task.status || 'Not recorded');
      }

      item.append(top, details);

      const resource = createSafeLink(log.resource_url, 'Open learning resource');
      if (resource) item.appendChild(resource);

      const evidence = createSafeLink(log.evidence_url, 'View submitted evidence');
      if (evidence) item.appendChild(evidence);

      content.appendChild(item);
    }
  }

  function renderProfessorLearningCalendar(snapshot) {
    const calendar = qs('#prof-learning-calendar');
    const monthLabel = qs('#prof-calendar-month');
    if (!calendar || !monthLabel) return;

    const range = getProfessorCalendarRange();
    const year = professorCalendarMonth.getFullYear();
    const month = professorCalendarMonth.getMonth();

    monthLabel.textContent = professorCalendarMonth.toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
    calendar.replaceChildren();

    for (const weekday of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) {
      const label = document.createElement('span');
      label.className = 'prof-calendar-weekday';
      label.textContent = weekday;
      calendar.appendChild(label);
    }

    const logsByDate = new Map();
    if (!range.invalid) {
      for (const log of snapshot?.dailyLogs || []) {
        if (!log.log_date) continue;
        if (range.start && log.log_date < range.start) continue;
        if (range.end && log.log_date > range.end) continue;
        logsByDate.set(log.log_date, (logsByDate.get(log.log_date) || 0) + 1);
      }
    }

    const firstDay = new Date(year, month, 1);
    const offset = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let slot = 0; slot < 42; slot += 1) {
      const dayNumber = slot - offset + 1;
      const date = new Date(year, month, dayNumber);
      const inMonth = dayNumber >= 1 && dayNumber <= daysInMonth;
      const dateKey = professorLocalDateKey(date);
      const sessionCount = inMonth ? (logsByDate.get(dateKey) || 0) : 0;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'prof-calendar-day';
      button.disabled = !inMonth;
      if (!inMonth) button.classList.add('is-outside');
      if (sessionCount) button.classList.add('has-learning');
      if (dateKey === professorCalendarSelectedDate) button.classList.add('is-selected');
      button.dataset.dateKey = dateKey;
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute(
        'aria-label',
        `${dateKey}: ${sessionCount ? `${sessionCount} saved learning update${sessionCount === 1 ? '' : 's'}` : 'No saved learning update'}`
      );
      button.title = sessionCount
        ? `${sessionCount} saved learning update(s) — select to view`
        : 'No learning update recorded';

      const number = document.createElement('span');
      number.className = 'prof-calendar-day__number';
      number.textContent = String(date.getDate());
      button.appendChild(number);

      if (sessionCount) {
        const medal = document.createElement('span');
        medal.className = 'prof-calendar-day__medal';
        medal.setAttribute('aria-hidden', 'true');
        medal.textContent = '🏅';
        button.appendChild(medal);

        if (sessionCount > 1) {
          const count = document.createElement('small');
          count.className = 'prof-calendar-day__count';
          count.textContent = String(sessionCount);
          button.appendChild(count);
        }
      }

      calendar.appendChild(button);
    }
  }

  function renderProfessorDashboard() {
    const {
      professorSnapshot,
      professorSession,
      profile,
      monitoringRealtimeStatus,
    } = appStore.getState();

    setBadge(
      qs('#prof-realtime-badge'),
      REALTIME_BADGE_BY_STATUS[monitoringRealtimeStatus] ||
        REALTIME_BADGE_BY_STATUS.disconnected
    );

    const displayName =
      professorSession?.enteredEmail ||
      professorSession?.displayName ||
      profile?.full_name ||
      'Professor';
    const isVerified = Boolean(
      professorSession ? professorSession.identityVerified : profile?.role === 'professor'
    );
    setText(qs('#prof-user-avatar'), getInitials(displayName, 'PR'));
    setText(qs('#prof-user-name'), displayName);
    setText(
      qs('#prof-identity-note'),
      isVerified ? 'Verified Professor Account' : 'Unverified Display Label (Shared Code)'
    );
    setText(
      qs('#prof-session-badge'),
      isVerified ? 'Verified Faculty Account' : 'Shared Access Session (Unverified Label)'
    );

    if (!professorSnapshot) return;

    renderProfessorLearningCalendar(professorSnapshot);
    const learner = professorSnapshot.learner;
    setText(
      qs('#prof-learner-heading'),
      learner ? `Monitoring: ${learner.full_name}` : 'Monitored Learner'
    );
    setText(
      qs('#prof-learner-meta'),
      learner?.learning_focus
        ? `Learning Focus: ${learner.learning_focus}`
        : 'Read-only live view synchronized via Supabase Realtime'
    );


    const overview = computeProfessorOverviewMetrics(professorSnapshot);
    setText(qs('#prof-kpi-skills'), String(overview.totalSkills));
    setText(qs('#prof-kpi-plans'), String(overview.totalPlans));
    setText(qs('#prof-kpi-weeks'), String(overview.totalWeeksCreated));
    setText(qs('#prof-kpi-completed-weeks'), String(overview.completedWeeks));
    setText(qs('#prof-kpi-pending-weeks'), String(overview.pendingWeeks));
    setText(qs('#prof-kpi-tasks'), String(overview.totalTasks));
    setText(qs('#prof-kpi-completed-tasks'), String(overview.completedTasks));
    setText(qs('#prof-kpi-pending-tasks'), String(overview.pendingTasks));
    setText(qs('#prof-kpi-hours'), `${overview.totalLearningHours.toFixed(1)} hrs`);
    setText(qs('#prof-kpi-progress'), `${overview.overallProgress}%`);

    syncSkillFilters(professorSnapshot.skills || []);
    renderSkillsTable(professorSnapshot.skills || []);
    renderCompletedTasksTable(professorSnapshot);
    renderOverallProgressBreakdown(professorSnapshot);
    renderRecentActivities(professorSnapshot);
    renderPlansMonitoring(professorSnapshot);
    renderDailyMonitoring(professorSnapshot);
    renderLearningHistory(professorSnapshot);
    renderWeeklyReport(professorSnapshot);
    renderHoursAnalytics(professorSnapshot);
  }

  function syncProfessorRoute(route) {
    const meta = ROUTE_META[route] || ROUTE_META['/professor'];
    setText(qs('#prof-page-title'), meta.title);
    setText(qs('#prof-page-subtitle'), meta.subtitle);

    for (const item of qsa('.prof-nav-item')) {
      item.classList.toggle('is-active', item.dataset.profRoute === route);
    }
    for (const panel of qsa('.prof-view-panel')) {
      panel.hidden = panel.dataset.profView !== route;
    }
  }


  qs('#prof-learning-calendar')?.addEventListener('click', (event) => {
    const day = event.target.closest('.prof-calendar-day');
    if (!day || day.disabled) return;

    professorCalendarSelectedDate = day.dataset.dateKey || null;
    const snapshot = appStore.getState().professorSnapshot;
    if (!snapshot || !professorCalendarSelectedDate) return;

    renderProfessorLearningCalendar(snapshot);
    renderProfessorCalendarDetails(snapshot, professorCalendarSelectedDate);

    const modal = qs('#prof-calendar-modal');
    if (modal?.showModal) modal.showModal();
  });

  qs('#prof-calendar-prev')?.addEventListener('click', () => {
    professorCalendarMonth = new Date(
      professorCalendarMonth.getFullYear(),
      professorCalendarMonth.getMonth() - 1,
      1
    );
    renderProfessorLearningCalendar(appStore.getState().professorSnapshot);
  });

  qs('#prof-calendar-next')?.addEventListener('click', () => {
    professorCalendarMonth = new Date(
      professorCalendarMonth.getFullYear(),
      professorCalendarMonth.getMonth() + 1,
      1
    );
    renderProfessorLearningCalendar(appStore.getState().professorSnapshot);
  });

  qs('#prof-calendar-start')?.addEventListener('change', () => {
    renderProfessorLearningCalendar(appStore.getState().professorSnapshot);
  });
  qs('#prof-calendar-end')?.addEventListener('change', () => {
    renderProfessorLearningCalendar(appStore.getState().professorSnapshot);
  });
  qs('#prof-calendar-range-clear')?.addEventListener('click', () => {
    const start = qs('#prof-calendar-start');
    const end = qs('#prof-calendar-end');
    if (start) start.value = '';
    if (end) end.value = '';
    renderProfessorLearningCalendar(appStore.getState().professorSnapshot);
  });

  qs('#prof-calendar-modal-close')?.addEventListener('click', () => {
    const modal = qs('#prof-calendar-modal');
    if (modal?.close) modal.close();
  });
  qs('#prof-calendar-modal')?.addEventListener('click', (event) => {
    if (event.target !== event.currentTarget) return;
    event.currentTarget.close();
  });

  refreshBtn?.addEventListener('click', () => refreshSnapshot());
  logoutBtn?.addEventListener('click', () => onLogout?.());
  skillFilter?.addEventListener('change', renderProfessorDashboard);
  plansSkillFilter?.addEventListener('change', renderProfessorDashboard);
  dailyDateFilter?.addEventListener('change', renderProfessorDashboard);
  dailySkillFilter?.addEventListener('change', renderProfessorDashboard);
  dailyClearBtn?.addEventListener('click', () => {
    if (dailyDateFilter) dailyDateFilter.value = '';
    if (dailySkillFilter) dailySkillFilter.value = 'all';
    renderProfessorDashboard();
  });
  historySearchInput?.addEventListener('input', renderProfessorDashboard);
  historyDateFilter?.addEventListener('change', renderProfessorDashboard);
  historySkillFilter?.addEventListener('change', renderProfessorDashboard);
  historyWeekFilter?.addEventListener('change', renderProfessorDashboard);
  historyTypeFilter?.addEventListener('change', renderProfessorDashboard);
  historyClearBtn?.addEventListener('click', () => {
    if (historySearchInput) historySearchInput.value = '';
    if (historyDateFilter) historyDateFilter.value = '';
    if (historySkillFilter) historySkillFilter.value = 'all';
    if (historyWeekFilter) historyWeekFilter.value = 'all';
    if (historyTypeFilter) historyTypeFilter.value = 'all';
    renderProfessorDashboard();
  });
  weeklySkillFilter?.addEventListener('change', renderProfessorDashboard);
  weeklyWeekFilter?.addEventListener('change', renderProfessorDashboard);

  return {
    refreshSnapshot,
    renderProfessorDashboard,
    syncProfessorRoute,
  };
}
