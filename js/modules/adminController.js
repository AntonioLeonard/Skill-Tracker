import {
  hideAlert,
  qs,
  qsa,
  setBadge,
  setButtonLoading,
  setText,
  showAlert,
} from './dom.js';
import { appStore } from './state.js';
import {
  buildCompletedTasksList,
  buildDailyMonitoringFeed,
  buildLoginHistoryRows,
  buildMonthlyReports,
  buildProfessorAccessHistory,
  buildProfessorPlansBreakdown,
  buildWeeklyReports,
  computeAdminOverviewMetrics,
  computeLearningHoursCharts,
  computeProfessorOverviewMetrics,
  filterAuditEvents,
} from './monitoringMetrics.js';
import {
  fetchAdminSnapshot,
  formatAdminErrorMessage,
  setMonitoredLearner,
  setUserAccountStatus,
} from '../services/adminService.js';
import { formatDuration } from '../services/dailyLogService.js';
import { isValidHttpUrl } from '../utils/validators.js';

const REALTIME_BADGE_BY_STATUS = {
  connected: { text: 'Realtime: Live', variant: 'primary' },
  connecting: { text: 'Realtime: Connecting...', variant: 'gold' },
  error: { text: 'Realtime: Reconnecting', variant: 'neutral' },
  disconnected: { text: 'Realtime: Offline', variant: 'neutral' },
};

const ROUTE_META = {
  '/admin': {
    title: 'Super Admin Overview',
    subtitle: 'Platform-wide users, login audit logs, and learning oversight.',
  },
  '/admin/users': {
    title: 'Registered Users & Monitoring Target',
    subtitle: 'Inspect total registered users, account status, and professor monitoring target.',
  },
  '/admin/logins': {
    title: 'Login & Professor Access History',
    subtitle: 'Audit log of sign-ins, unverified shared-code professor labels, session duration, and status.',
  },
  '/admin/monitoring': {
    title: 'Learner Activity & Progress History',
    subtitle: 'Skills created, learning plan history, weekly goals, task completions, and study duration.',
  },
  '/admin/weekly': {
    title: 'Weekly & Monthly Reports',
    subtitle: 'Learning hours, completed tasks, learning sessions, and weekly/monthly progress.',
  },
  '/admin/daily': {
    title: 'Daily Progress Updates',
    subtitle: 'Chronological daily learning sessions, summaries, difficulties, and evidence links.',
  },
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

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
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

function appendEmptyRow(tbody, colSpan, message) {
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = colSpan;
  td.className = 'table-cell-sub';
  td.textContent = message;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function renderAdminBarChart(containerEl, series) {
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
    'aria-label': 'Platform weekly learning hours chart',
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
  const barW = Math.min(30, slotW * 0.56);

  series.forEach((item, idx) => {
    const barH = Math.max(item.hours > 0 ? 4 : 0, (item.hours / maxHours) * plotH);
    const x = padLeft + idx * slotW + (slotW - barW) / 2;
    const y = padTop + plotH - barH;
    const isLatest = idx === series.length - 1;

    const bar = createSvgElement('rect', {
      x,
      y,
      width: barW,
      height: barH,
      rx: 6,
      fill: isLatest ? '#907346' : '#6D4835',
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

function renderAdminTaskDonut(donutEl, legendEl, tasks = []) {
  if (!donutEl || !legendEl) return;
  donutEl.innerHTML = '';
  legendEl.innerHTML = '';

  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const inProgress = tasks.filter((t) => t.status === 'In Progress').length;
  const notStarted = Math.max(0, total - completed - inProgress);

  const size = 148;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  const svg = createSvgElement('svg', {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    role: 'img',
    'aria-label': 'Platform task completion distribution chart',
  });

  svg.appendChild(
    createSvgElement('circle', {
      cx,
      cy,
      r: radius,
      fill: 'none',
      stroke: '#EDE7DB',
      'stroke-width': 18,
    })
  );

  if (total > 0) {
    const segments = [
      { count: completed, color: '#6D4835' },
      { count: inProgress, color: '#907346' },
    ];
    let offset = 0;
    for (const seg of segments) {
      if (seg.count <= 0) continue;
      const len = (seg.count / total) * circumference;
      svg.appendChild(
        createSvgElement('circle', {
          cx,
          cy,
          r: radius,
          fill: 'none',
          stroke: seg.color,
          'stroke-width': 18,
          'stroke-dasharray': `${len} ${circumference}`,
          'stroke-dashoffset': -offset,
          transform: `rotate(-90 ${cx} ${cy})`,
        })
      );
      offset += len;
    }
  }

  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const valText = createSvgElement('text', {
    x: cx,
    y: cy + 2,
    'text-anchor': 'middle',
    class: 'chart-value-text',
  });
  valText.textContent = `${pct}%`;

  const subText = createSvgElement('text', {
    x: cx,
    y: cy + 16,
    'text-anchor': 'middle',
    class: 'chart-axis-text',
  });
  subText.textContent = `${completed}/${total}`;

  svg.append(valText, subText);
  donutEl.appendChild(svg);

  const items = [
    { label: 'Completed', count: completed, cls: 'primary' },
    { label: 'In Progress', count: inProgress, cls: 'gold' },
    { label: 'Not Started', count: notStarted, cls: 'cream' },
  ];
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'donut-legend__row';
    const lbl = document.createElement('span');
    lbl.className = 'donut-legend__label';
    const swatch = document.createElement('span');
    swatch.className = `legend-swatch legend-swatch--${item.cls}`;
    const txt = document.createElement('span');
    txt.textContent = item.label;
    lbl.append(swatch, txt);
    const val = document.createElement('strong');
    val.textContent = String(item.count);
    row.append(lbl, val);
    legendEl.appendChild(row);
  }
}

/**
 * Wires the Super Admin Dashboard (all 13 monitoring & reporting modules).
 */
export function initAdminController({ onLogout } = {}) {
  const alertEl = qs('#admin-alert');
  const loadingBannerEl = qs('#admin-loading-banner');
  const errorPanelEl = qs('#admin-error-panel');
  const errorTextEl = qs('#admin-error-text');
  const retryBtn = qs('#admin-retry-btn');
  const refreshBtn = qs('#admin-refresh-btn');
  const logoutBtn = qs('#admin-nav-logout-btn');

  // Search & Filter controls for Users and Login History
  const usersSearchInput = qs('#admin-users-search');
  const usersRoleFilter = qs('#admin-users-role-filter');
  const loginsSearchInput = qs('#admin-logins-search');
  const loginsRoleFilter = qs('#admin-logins-role-filter');

  // Timeline filters
  const timelineDateInput = qs('#admin-timeline-date');
  const timelineEventSelect = qs('#admin-timeline-event');
  const timelineUserSelect = qs('#admin-timeline-user');
  const timelineClearBtn = qs('#admin-timeline-clear-btn');
  const timelineListEl = qs('#admin-timeline-list');
  const timelineEmptyEl = qs('#admin-timeline-empty');

  // User activity & monitoring controls
  const monitoredLearnerSelect = qs('#admin-monitored-learner-select');
  const saveMonitoredBtn = qs('#admin-save-monitored-btn');
  const monitoringLearnerSelect = qs('#admin-monitoring-learner-select');

  let selectedMonitoringLearnerId = '';

  function getAuthTokens() {
    const { adminSession, session } = appStore.getState();
    return {
      adminToken: adminSession?.token || '',
      accessToken: session?.access_token || '',
    };
  }

  function showAdminLoadError(message) {
    if (errorPanelEl && errorTextEl) {
      errorTextEl.textContent = message;
      errorPanelEl.hidden = false;
    } else {
      showAlert(alertEl, message, 'error');
    }
  }

  function hideAdminLoadError() {
    if (errorPanelEl) errorPanelEl.hidden = true;
    hideAlert(alertEl);
  }

  let refreshInFlight = null;
  let refreshQueued = false;

  async function refreshSnapshot() {
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }

    const { adminToken, accessToken } = getAuthTokens();
    if (!adminToken && !accessToken) return;

    refreshInFlight = (async () => {
      do {
        refreshQueued = false;
        hideAdminLoadError();
        if (loadingBannerEl) loadingBannerEl.hidden = false;
        setButtonLoading(refreshBtn, true, 'Refreshing...', 'Refresh');

        const { snapshot, error } = await fetchAdminSnapshot({ adminToken, accessToken });

        if (loadingBannerEl) loadingBannerEl.hidden = true;
        setButtonLoading(refreshBtn, false, 'Refreshing...', 'Refresh');

        if (error || !snapshot) {
          showAdminLoadError(
            error?.message ||
              formatAdminErrorMessage(error, 'load Super Admin dashboard data')
          );
          return;
        }

        appStore.setState({ adminSnapshot: snapshot });
        renderAdminDashboard();
      } while (refreshQueued);
    })();

    try {
      await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  }

  function getSelectedLearnerId(snapshot) {
    const learners = (snapshot?.profiles || []).filter(
      (p) => (p.role || 'learner') === 'learner'
    );
    if (
      selectedMonitoringLearnerId &&
      learners.some((l) => l.id === selectedMonitoringLearnerId)
    ) {
      return selectedMonitoringLearnerId;
    }
    const targetId = snapshot?.monitoringSettings?.target_learner_id;
    if (targetId && learners.some((l) => l.id === targetId)) {
      selectedMonitoringLearnerId = targetId;
      return targetId;
    }
    selectedMonitoringLearnerId = learners[0]?.id || '';
    return selectedMonitoringLearnerId;
  }

  function syncLearnerSelectors(snapshot) {
    const profiles = snapshot?.profiles || [];
    const learners = profiles.filter((p) => (p.role || 'learner') === 'learner');
    const targetId = snapshot?.monitoringSettings?.target_learner_id || learners[0]?.id || '';

    if (monitoredLearnerSelect) {
      monitoredLearnerSelect.innerHTML = '';
      for (const l of learners) {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = `${l.full_name} (${l.email})`;
        monitoredLearnerSelect.appendChild(opt);
      }
      if (targetId) monitoredLearnerSelect.value = targetId;
    }

    if (monitoringLearnerSelect) {
      const current = getSelectedLearnerId(snapshot);
      monitoringLearnerSelect.innerHTML = '';
      for (const l of learners) {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = `${l.full_name} (${l.email})`;
        monitoringLearnerSelect.appendChild(opt);
      }
      if (current) monitoringLearnerSelect.value = current;
    }

    if (timelineUserSelect) {
      const prevUser = timelineUserSelect.value || 'all';
      timelineUserSelect.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Users';
      timelineUserSelect.appendChild(allOpt);

      const profSharedOpt = document.createElement('option');
      profSharedOpt.value = 'professor_shared';
      profSharedOpt.textContent = 'Professor (Shared Access Sessions)';
      timelineUserSelect.appendChild(profSharedOpt);

      for (const p of profiles) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.full_name} (${p.role})`;
        timelineUserSelect.appendChild(opt);
      }

      timelineUserSelect.value = prevUser;
    }
  }

  function renderTimeline(events) {
    if (!timelineListEl || !timelineEmptyEl) return;
    const date = timelineDateInput?.value || '';
    const eventType = timelineEventSelect?.value || 'all';
    const userId = timelineUserSelect?.value || 'all';

    if (timelineClearBtn) {
      timelineClearBtn.hidden = !(date || eventType !== 'all' || userId !== 'all');
    }

    const filtered = filterAuditEvents(events, { date, eventType, userId });
    timelineListEl.innerHTML = '';

    if (filtered.length === 0) {
      timelineEmptyEl.hidden = false;
      return;
    }
    timelineEmptyEl.hidden = true;

    for (const ev of filtered.slice(0, 80)) {
      const li = document.createElement('li');
      li.className = 'item-list__row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'item-list__title';
      title.textContent = ev.event_description;

      const meta = document.createElement('div');
      meta.className = 'item-list__meta';
      meta.textContent = `${ev.actor_display_name || 'System'} (${ev.actor_role}) · ${ev.event_type}`;
      info.append(title, meta);

      const aside = document.createElement('span');
      aside.className = 'item-list__aside';
      aside.textContent = `${formatDate(ev.created_at)} ${formatTime(ev.created_at)}`;

      li.append(info, aside);
      timelineListEl.appendChild(li);
    }
  }

  function renderUsersTable(profiles) {
    const tbody = qs('#admin-users-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const search = (usersSearchInput?.value || '').trim().toLowerCase();
    const roleFilter = usersRoleFilter?.value || 'all';
    const filtered = profiles.filter((p) => {
      if (roleFilter !== 'all' && (p.role || 'learner') !== roleFilter) {
        return false;
      }
      if (search) {
        const hay = `${p.full_name || ''} ${p.email || ''} ${p.role || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      appendEmptyRow(
        tbody,
        7,
        profiles.length === 0
          ? 'No registered users yet.'
          : 'No users match the selected search or role filter.'
      );
      return;
    }

    const currentAdminId = appStore.getState().session?.user?.id || null;

    for (const p of filtered) {
      const tr = document.createElement('tr');

      const tdName = document.createElement('td');
      tdName.className = 'table-cell-title';
      tdName.textContent = p.full_name;

      const tdEmail = document.createElement('td');
      tdEmail.textContent = p.email || '—';

      const tdRole = document.createElement('td');
      const roleVariant =
        p.role === 'super_admin'
          ? 'gold'
          : p.role === 'professor'
            ? 'primary'
            : 'cream';
      tdRole.appendChild(createBadge(p.role || 'learner', roleVariant));

      const tdReg = document.createElement('td');
      tdReg.textContent = formatDate(p.created_at);

      const tdLast = document.createElement('td');
      tdLast.textContent = p.last_login_at
        ? `${formatDate(p.last_login_at)} ${formatTime(p.last_login_at)}`
        : 'Never';

      const tdStatus = document.createElement('td');
      tdStatus.appendChild(
        createBadge(
          p.account_status || 'active',
          p.account_status === 'suspended' ? 'neutral' : 'primary'
        )
      );

      const tdAction = document.createElement('td');
      if (p.id !== currentAdminId && p.role !== 'super_admin') {
        const nextStatus =
          p.account_status === 'suspended' ? 'active' : 'suspended';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'btn btn--outline btn--sm';
        toggleBtn.textContent =
          nextStatus === 'suspended' ? 'Suspend' : 'Activate';
        toggleBtn.addEventListener('click', async () => {
          const { adminToken, accessToken } = getAuthTokens();
          const { error } = await setUserAccountStatus({
            targetUserId: p.id,
            accountStatus: nextStatus,
            adminToken,
            accessToken,
          });
          if (error) {
            showAlert(alertEl, error.message, 'error');
            return;
          }
          await refreshSnapshot();
          showAlert(
            alertEl,
            `Updated ${p.full_name}'s status to ${nextStatus}.`,
            'success'
          );
        });
        tdAction.appendChild(toggleBtn);
      } else {
        tdAction.textContent = 'Owner';
      }

      tr.append(tdName, tdEmail, tdRole, tdReg, tdLast, tdStatus, tdAction);
      tbody.appendChild(tr);
    }
  }

  function renderProfessorAccessHistoryTable(loginHistory) {
    const tbody = qs('#admin-prof-access-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const rows = buildProfessorAccessHistory(loginHistory);
    if (rows.length === 0) {
      appendEmptyRow(tbody, 6, 'No professor access sessions recorded yet.');
      return;
    }

    for (const row of rows) {
      const tr = document.createElement('tr');

      const tdLabel = document.createElement('td');
      tdLabel.className = 'table-cell-title';
      tdLabel.textContent = row.enteredLabel;

      const tdIdentity = document.createElement('td');
      tdIdentity.appendChild(
        createBadge(
          row.isVerifiedIdentity ? 'Verified Account' : 'Unverified Display Label',
          row.isVerifiedIdentity ? 'primary' : 'gold'
        )
      );

      const tdDate = document.createElement('td');
      tdDate.textContent = formatDate(row.accessAt);

      const tdTime = document.createElement('td');
      tdTime.textContent = formatTime(row.accessAt);

      const tdDuration = document.createElement('td');
      tdDuration.textContent = row.sessionDuration;

      const tdStatus = document.createElement('td');
      const statusVariant =
        row.sessionStatus === 'Active'
          ? 'primary'
          : row.sessionStatus === 'Signed Out'
            ? 'cream'
            : 'neutral';
      tdStatus.appendChild(createBadge(row.sessionStatus, statusVariant));

      tr.append(tdLabel, tdIdentity, tdDate, tdTime, tdDuration, tdStatus);
      tbody.appendChild(tr);
    }
  }

  function renderLoginHistoryTable(loginHistory) {
    const tbody = qs('#admin-logins-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const search = (loginsSearchInput?.value || '').trim().toLowerCase();
    const roleFilter = loginsRoleFilter?.value || 'all';
    const rows = buildLoginHistoryRows(loginHistory).filter((row) => {
      if (roleFilter !== 'all' && row.role !== roleFilter) {
        return false;
      }
      if (search) {
        const hay = `${row.display_name || ''} ${row.email || ''} ${row.role || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (rows.length === 0) {
      appendEmptyRow(
        tbody,
        6,
        loginHistory.length === 0
          ? 'No login events recorded yet.'
          : 'No login events match the current filter.'
      );
      return;
    }

    for (const row of rows) {
      const tr = document.createElement('tr');

      const tdIdentity = document.createElement('td');
      const title = document.createElement('div');
      title.className = 'table-cell-title';
      title.textContent = row.display_name || row.email || '—';
      const sub = document.createElement('div');
      sub.className = 'table-cell-sub';
      sub.textContent =
        row.role === 'professor' && !row.identity_verified
          ? `${row.email || row.display_name} (Unverified shared-code label)`
          : row.email || row.session_info || '';
      tdIdentity.append(title, sub);

      const tdRole = document.createElement('td');
      tdRole.appendChild(
        createBadge(
          row.role,
          row.role === 'super_admin'
            ? 'gold'
            : row.role === 'professor'
              ? 'primary'
              : 'cream'
        )
      );

      const tdDate = document.createElement('td');
      tdDate.textContent = formatDate(row.login_at);

      const tdTime = document.createElement('td');
      tdTime.textContent = formatTime(row.login_at);

      const tdLogout = document.createElement('td');
      tdLogout.textContent = row.logout_at
        ? `${formatDate(row.logout_at)} ${formatTime(row.logout_at)}`
        : '—';

      const tdStatus = document.createElement('td');
      const statusVariant =
        row.sessionStatus === 'Active'
          ? 'primary'
          : row.sessionStatus === 'Signed Out'
            ? 'cream'
            : 'neutral';
      tdStatus.appendChild(createBadge(row.sessionStatus, statusVariant));

      tr.append(tdIdentity, tdRole, tdDate, tdTime, tdLogout, tdStatus);
      tbody.appendChild(tr);
    }
  }

  function renderLearnerMonitoringSection(snapshot) {
    const learnerId = getSelectedLearnerId(snapshot);
    const skills = (snapshot?.skills || []).filter((s) => s.user_id === learnerId);
    const plans = (snapshot?.plans || []).filter((p) => p.user_id === learnerId);
    const weeks = (snapshot?.weeks || []).filter((w) => w.user_id === learnerId);
    const tasks = (snapshot?.tasks || []).filter((t) => t.user_id === learnerId);
    const dailyLogs = (snapshot?.dailyLogs || []).filter(
      (l) => l.user_id === learnerId
    );

    const stats = computeProfessorOverviewMetrics({
      skills,
      plans,
      weeks,
      tasks,
      dailyLogs,
    });
    const weeklyGoalsAdded = weeks.filter(
      (w) => String(w.objective || '').trim().length > 0 || (Array.isArray(w.topics) && w.topics.length > 0)
    );

    setText(qs('#admin-mon-skills'), String(stats.totalSkills));
    setText(qs('#admin-mon-plans'), String(stats.totalPlans));
    setText(qs('#admin-mon-weeks'), String(weeklyGoalsAdded.length));
    setText(
      qs('#admin-mon-week-split'),
      `${stats.completedWeeks} / ${stats.pendingWeeks}`
    );
    setText(qs('#admin-mon-tasks-total'), String(stats.totalTasks));
    setText(
      qs('#admin-mon-tasks-split'),
      `${stats.completedTasks} / ${stats.pendingTasks}`
    );
    setText(
      qs('#admin-mon-daily'),
      `${dailyLogs.length} · ${stats.totalLearningHours.toFixed(1)}h`
    );
    setText(qs('#admin-mon-progress'), `${stats.overallProgress}%`);

    const skillsTbody = qs('#admin-mon-skills-tbody');
    if (skillsTbody) {
      skillsTbody.innerHTML = '';
      if (skills.length === 0) {
        appendEmptyRow(skillsTbody, 5, 'No skills created by this learner yet.');
      }
      for (const s of skills) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'table-cell-title';
        td1.textContent = s.name;
        const td2 = document.createElement('td');
        td2.textContent = s.category;
        const td3 = document.createElement('td');
        td3.textContent = `${s.current_level} → ${s.target_level}`;
        const td4 = document.createElement('td');
        td4.appendChild(createBadge(s.status, 'primary'));
        const td5 = document.createElement('td');
        td5.textContent = `${s.progress_percentage}%`;
        tr.append(td1, td2, td3, td4, td5);
        skillsTbody.appendChild(tr);
      }
    }

    const plansTbody = qs('#admin-mon-plans-tbody');
    if (plansTbody) {
      const plansBreakdown = buildProfessorPlansBreakdown({ skills, plans, weeks, tasks });
      plansTbody.innerHTML = '';
      if (plansBreakdown.length === 0) {
        appendEmptyRow(plansTbody, 6, 'No learning plans created yet.');
      }
      for (const p of plansBreakdown) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'table-cell-title';
        td1.textContent = p.title;
        const td2 = document.createElement('td');
        td2.textContent = p.skillName;
        const td3 = document.createElement('td');
        td3.textContent = formatDate(p.createdAt);
        const td4 = document.createElement('td');
        td4.textContent = formatDate(p.startDate);
        const td5 = document.createElement('td');
        td5.textContent = formatDate(p.targetDate);
        const td6 = document.createElement('td');
        td6.appendChild(createBadge(`${p.overallProgress}%`, 'primary'));
        tr.append(td1, td2, td3, td4, td5, td6);
        plansTbody.appendChild(tr);
      }
    }

    const goalsTbody = qs('#admin-mon-goals-tbody');
    if (goalsTbody) {
      goalsTbody.innerHTML = '';
      if (weeklyGoalsAdded.length === 0) {
        appendEmptyRow(goalsTbody, 4, 'No weekly goals or topics added yet.');
      }
      for (const w of weeklyGoalsAdded) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'table-cell-title';
        td1.textContent = `Week ${w.week_number}`;
        const td2 = document.createElement('td');
        td2.textContent = w.objective || w.title || '—';
        const td3 = document.createElement('td');
        td3.textContent = Array.isArray(w.topics) && w.topics.length > 0 ? w.topics.join(', ') : '—';
        const td4 = document.createElement('td');
        td4.textContent = formatDate(w.updated_at || w.created_at);
        tr.append(td1, td2, td3, td4);
        goalsTbody.appendChild(tr);
      }
    }

    const completedTbody = qs('#admin-mon-completed-tasks-tbody');
    if (completedTbody) {
      const completedTasks = buildCompletedTasksList({ skills, tasks });
      completedTbody.innerHTML = '';
      if (completedTasks.length === 0) {
        appendEmptyRow(completedTbody, 5, 'No completed tasks recorded yet.');
      }
      for (const t of completedTasks) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'table-cell-title';
        td1.textContent = t.title;
        const td2 = document.createElement('td');
        td2.textContent = t.skillName;
        const td3 = document.createElement('td');
        td3.textContent = `Week ${t.week_number}`;
        const td4 = document.createElement('td');
        td4.textContent = formatDate(t.completionDate);
        const td5 = document.createElement('td');
        td5.appendChild(createBadge('Completed', 'gold'));
        tr.append(td1, td2, td3, td4, td5);
        completedTbody.appendChild(tr);
      }
    }

    const weeklyTbody = qs('#admin-weekly-tbody');
    if (weeklyTbody) {
      const weeklyRows = buildWeeklyReports({ plans, weeks, tasks, dailyLogs });
      weeklyTbody.innerHTML = '';
      for (const row of weeklyRows) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'table-cell-title';
        td1.textContent = `Week ${row.weekNumber}`;
        const td2 = document.createElement('td');
        td2.textContent = row.objectives;
        const td3 = document.createElement('td');
        td3.textContent = `${row.learningHours.toFixed(1)} hrs`;
        const td4 = document.createElement('td');
        td4.textContent = String(row.tasksCompleted);
        const td5 = document.createElement('td');
        td5.textContent = String(row.tasksPending);
        const td6 = document.createElement('td');
        td6.textContent = String(row.learningSessions);
        const td7 = document.createElement('td');
        td7.textContent = `${row.completionPercentage}%`;
        tr.append(td1, td2, td3, td4, td5, td6, td7);
        weeklyTbody.appendChild(tr);
      }
    }

    const monthlyTbody = qs('#admin-monthly-tbody');
    if (monthlyTbody) {
      const monthlyRows = buildMonthlyReports({
        tasks: snapshot?.tasks || [],
        dailyLogs: snapshot?.dailyLogs || [],
      });
      monthlyTbody.innerHTML = '';
      for (const row of monthlyRows) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'table-cell-title';
        td1.textContent = row.monthLabel;
        const td2 = document.createElement('td');
        td2.textContent = `${row.learningHours.toFixed(1)} hrs`;
        const td3 = document.createElement('td');
        td3.textContent = String(row.completedTasks);
        const td4 = document.createElement('td');
        td4.textContent = String(row.learningSessions);
        const td5 = document.createElement('td');
        td5.textContent = `${row.monthlyProgress}%`;
        const td6 = document.createElement('td');
        td6.textContent = `${row.overallProgress}%`;
        tr.append(td1, td2, td3, td4, td5, td6);
        monthlyTbody.appendChild(tr);
      }
    }

    const dailyList = qs('#admin-daily-list');
    if (dailyList) {
      const feed = buildDailyMonitoringFeed({
        skills: snapshot?.skills || [],
        tasks: snapshot?.tasks || [],
        dailyLogs: snapshot?.dailyLogs || [],
        profiles: snapshot?.profiles || [],
      });
      dailyList.innerHTML = '';
      if (feed.length === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'table-cell-sub';
        emptyMsg.textContent = 'No daily learning progress updates recorded yet.';
        dailyList.appendChild(emptyMsg);
      }
      for (const log of feed) {
        const card = document.createElement('article');
        card.className = 'log-card';
        const top = document.createElement('div');
        top.className = 'log-card__top';
        const title = document.createElement('div');
        const h = document.createElement('h4');
        h.className = 'log-card__title';
        h.textContent = `${log.topic_learned} (${log.skillName})`;
        const m = document.createElement('div');
        m.className = 'log-card__meta';
        m.textContent = `${log.learnerName} · ${formatDate(log.log_date)} · ${formatDuration(log.duration_minutes)}`;
        title.append(h, m);
        top.append(title, createBadge(log.task_status, 'primary'));
        const summary = document.createElement('p');
        summary.className = 'log-card__summary';
        summary.textContent = log.summary;
        card.append(top, summary);

        if (log.difficulties) {
          const diff = document.createElement('div');
          diff.className = 'log-card__difficulties';
          diff.textContent = `Difficulties faced: ${log.difficulties}`;
          card.appendChild(diff);
        }

        const resLink = createSafeLink(log.resource_url, 'Resource');
        const evLink = createSafeLink(log.evidence_url, 'Evidence');
        if (resLink || evLink) {
          const row = document.createElement('div');
          row.className = 'log-card__links';
          if (resLink) row.appendChild(resLink);
          if (evLink) row.appendChild(evLink);
          card.appendChild(row);
        }

        dailyList.appendChild(card);
      }
    }
  }

  function renderAdminDashboard() {
    const { adminSnapshot, adminSession, profile, monitoringRealtimeStatus } =
      appStore.getState();

    const rtBadge = qs('#admin-realtime-badge');
    setBadge(
      rtBadge,
      REALTIME_BADGE_BY_STATUS[monitoringRealtimeStatus] ||
        REALTIME_BADGE_BY_STATUS.disconnected
    );

    const displayName = adminSession?.displayName || profile?.full_name || 'Super Admin';
    setText(qs('#admin-user-name'), displayName);

    if (!adminSnapshot) return;

    syncLearnerSelectors(adminSnapshot);

    const overview = computeAdminOverviewMetrics(adminSnapshot);
    setText(qs('#admin-kpi-learners'), String(overview.totalRegisteredUsers));
    setText(
      qs('#admin-kpi-users-meta'),
      `${overview.totalLearners} learner${overview.totalLearners === 1 ? '' : 's'}`
    );
    setText(qs('#admin-kpi-professors'), String(overview.totalProfessorAccessSessions));
    setText(qs('#admin-kpi-logins'), String(overview.totalSuccessfulLogins));
    setText(qs('#admin-kpi-plans'), String(overview.totalPlansCreated));
    setText(qs('#admin-kpi-tasks'), String(overview.totalCompletedTasks));
    setText(
      qs('#admin-kpi-tasks-meta'),
      `of ${overview.totalTasks} total task${overview.totalTasks === 1 ? '' : 's'}`
    );
    setText(qs('#admin-kpi-hours'), `${overview.totalLearningHours.toFixed(1)} hrs`);
    setText(qs('#admin-kpi-progress'), `${overview.overallProgress}%`);

    const hoursCharts = computeLearningHoursCharts(adminSnapshot.dailyLogs || []);
    renderAdminBarChart(qs('#admin-chart-weekly'), hoursCharts.weeklySeries);
    renderAdminTaskDonut(
      qs('#admin-chart-progress'),
      qs('#admin-chart-progress-legend'),
      adminSnapshot.tasks || []
    );

    renderTimeline(adminSnapshot.auditEvents || []);
    renderUsersTable(adminSnapshot.profiles || []);
    renderProfessorAccessHistoryTable(adminSnapshot.loginHistory || []);
    renderLoginHistoryTable(adminSnapshot.loginHistory || []);
    renderLearnerMonitoringSection(adminSnapshot);
  }

  function syncAdminRoute(route) {
    const meta = ROUTE_META[route] || ROUTE_META['/admin'];
    setText(qs('#admin-page-title'), meta.title);
    setText(qs('#admin-page-subtitle'), meta.subtitle);

    for (const item of qsa('.admin-nav-item')) {
      item.classList.toggle('is-active', item.dataset.adminRoute === route);
    }
    for (const panel of qsa('.admin-view-panel')) {
      panel.hidden = panel.dataset.adminView !== route;
    }
  }

  refreshBtn?.addEventListener('click', () => refreshSnapshot());
  retryBtn?.addEventListener('click', () => refreshSnapshot());
  logoutBtn?.addEventListener('click', () => onLogout?.());

  usersSearchInput?.addEventListener('input', renderAdminDashboard);
  usersRoleFilter?.addEventListener('change', renderAdminDashboard);
  loginsSearchInput?.addEventListener('input', renderAdminDashboard);
  loginsRoleFilter?.addEventListener('change', renderAdminDashboard);

  timelineDateInput?.addEventListener('change', renderAdminDashboard);
  timelineEventSelect?.addEventListener('change', renderAdminDashboard);
  timelineUserSelect?.addEventListener('change', renderAdminDashboard);
  timelineClearBtn?.addEventListener('click', () => {
    if (timelineDateInput) timelineDateInput.value = '';
    if (timelineEventSelect) timelineEventSelect.value = 'all';
    if (timelineUserSelect) timelineUserSelect.value = 'all';
    renderAdminDashboard();
  });

  monitoringLearnerSelect?.addEventListener('change', () => {
    selectedMonitoringLearnerId = monitoringLearnerSelect.value;
    renderAdminDashboard();
  });

  saveMonitoredBtn?.addEventListener('click', async () => {
    const targetLearnerId = monitoredLearnerSelect?.value || '';
    const { adminToken, accessToken } = getAuthTokens();
    setButtonLoading(
      saveMonitoredBtn,
      true,
      'Saving...',
      'Save Monitoring Target'
    );
    const { error } = await setMonitoredLearner({
      targetLearnerId,
      adminToken,
      accessToken,
    });
    setButtonLoading(
      saveMonitoredBtn,
      false,
      'Saving...',
      'Save Monitoring Target'
    );
    if (error) {
      showAlert(alertEl, error.message, 'error');
      return;
    }
    await refreshSnapshot();
    showAlert(
      alertEl,
      'Designated monitored learner updated for Professors.',
      'success'
    );
  });

  return {
    refreshSnapshot,
    renderAdminDashboard,
    syncAdminRoute,
  };
}
