import {
  clearFormErrors,
  hideAlert,
  qs,
  setButtonLoading,
  setFieldError,
  setText,
  showAlert,
} from './dom.js';
import { appStore } from './state.js';
import {
  calculateDailyLogStats,
  createDailyLog,
  deleteDailyLog,
  formatDailyLogErrorMessage,
  formatDuration,
  groupLogsByDate,
  listDailyLogs,
  updateDailyLog,
} from '../services/dailyLogService.js';
import { listTasksBySkill, updateTask } from '../services/plannerService.js';
import { syncSkillProgressFromTasks } from '../services/skillService.js';
import { isValidHttpUrl, validateDailyLogForm } from '../utils/validators.js';

const STATUS_BADGE_VARIANT = {
  'Not Started': 'neutral',
  'In Progress': 'primary',
  Completed: 'gold',
};

const PRIORITY_BADGE_VARIANT = {
  High: 'gold',
  Medium: 'primary',
  Low: 'cream',
};

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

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

function createBadge(text, variant) {
  const span = document.createElement('span');
  span.className = `badge badge--${variant}`;
  span.textContent = text;
  return span;
}

function createExternalLink(href, label) {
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
 * Wires the Daily Learning Progress Tracker, Skill Tasks quick-updates,
 * Calendar Activity View, Search/Filterable Log Feed, Edit & Delete Confirmation,
 * and Detail Modal.
 */
export function initDailyProgressController({
  onSkillProgressSynced,
  onWorkspaceDataChanged,
} = {}) {
  const noSkillsEl = qs('#daily-no-skills');
  const workspaceEl = qs('#daily-workspace');
  const formTitleEl = qs('#daily-form-title');
  const formSubtitleEl = qs('#daily-form-subtitle');
  const alertEl = qs('#daily-log-alert');
  const form = qs('#daily-log-form');

  const logIdInput = qs('#log-id-input');
  const dateInput = qs('#log-date-input');
  const hoursInput = qs('#log-hours-input');
  const minutesInput = qs('#log-minutes-input');
  const skillSelect = qs('#log-skill-select');
  const taskSelect = qs('#log-task-select');
  const topicInput = qs('#log-topic-input');
  const taskStatusSelect = qs('#log-task-status-select');
  const summaryInput = qs('#log-summary-input');
  const difficultiesInput = qs('#log-difficulties-input');
  const resourceUrlInput = qs('#log-resource-url-input');
  const evidenceUrlInput = qs('#log-evidence-url-input');
  const submitBtn = qs('#log-submit-btn');
  const cancelEditBtn = qs('#log-cancel-edit-btn');
  const resetBtn = qs('#log-reset-btn');

  const dateErr = qs('#log-date-error');
  const durationErr = qs('#log-duration-error');
  const skillErr = qs('#log-skill-error');
  const topicErr = qs('#log-topic-error');
  const summaryErr = qs('#log-summary-error');
  const resourceUrlErr = qs('#log-resource-url-error');
  const evidenceUrlErr = qs('#log-evidence-url-error');

  // Selected Skill Tasks elements
  const tasksSkillLabelEl = qs('#daily-tasks-skill-label');
  const tasksFilterSelect = qs('#daily-tasks-filter');
  const tasksAlertEl = qs('#daily-tasks-alert');
  const tasksEmptyEl = qs('#daily-tasks-empty');
  const tasksEmptyTitleEl = qs('#daily-tasks-empty-title');
  const tasksEmptyTextEl = qs('#daily-tasks-empty-text');
  const tasksListEl = qs('#daily-tasks-list');

  // Calendar & Feed elements
  const calendarMonthLabel = qs('#calendar-month-label');
  const calendarGrid = qs('#calendar-grid');
  const calendarPrevBtn = qs('#calendar-prev-btn');
  const calendarNextBtn = qs('#calendar-next-btn');
  const calendarClearBtn = qs('#calendar-clear-date-btn');

  const searchLogsInput = qs('#daily-logs-search-input');
  const filterSkillSelect = qs('#daily-logs-filter-skill');
  const filterDateInput = qs('#daily-logs-filter-date');
  const clearFiltersBtn = qs('#daily-logs-clear-filters-btn');
  const filterSubtitle = qs('#daily-logs-filter-subtitle');
  const logsLoadingEl = qs('#daily-logs-loading');
  const logsEmptyEl = qs('#daily-logs-empty');
  const logsEmptyTitleEl = qs('#daily-logs-empty-title');
  const logsEmptyTextEl = qs('#daily-logs-empty-text');
  const logsListEl = qs('#daily-logs-list');

  // Delete Confirmation Modal
  const deleteModalBackdrop = qs('#delete-log-modal-backdrop');
  const deleteLogTopicEl = qs('#delete-log-topic');
  const deleteLogAlertEl = qs('#delete-log-modal-alert');
  const deleteLogCancelBtn = qs('#delete-log-modal-cancel');
  const deleteLogConfirmBtn = qs('#delete-log-modal-confirm');

  // Detail Modal
  const detailModalBackdrop = qs('#log-detail-modal-backdrop');
  const detailTitleEl = qs('#log-detail-title');
  const detailMetaEl = qs('#log-detail-meta');
  const detailBodyEl = qs('#log-detail-body');
  const detailCloseBtn = qs('#log-detail-close');
  const detailDoneBtn = qs('#log-detail-done-btn');
  const detailEditBtn = qs('#log-detail-edit-btn');

  const now = new Date();
  let calendarYear = now.getFullYear();
  let calendarMonth = now.getMonth();
  let selectedDateFilter = null;
  let tasksForSelectedSkill = [];
  let pendingDeleteLog = null;
  let activeDetailLog = null;

  function getSkillName(skillId) {
    const { skills } = appStore.getState();
    return skills.find((s) => s.id === skillId)?.name || 'Skill';
  }

  function getTaskTitle(taskId) {
    if (!taskId) return null;
    const { allTasks } = appStore.getState();
    const task =
      allTasks.find((t) => t.id === taskId) ||
      tasksForSelectedSkill.find((t) => t.id === taskId);
    return task ? `Week ${task.week_number}: ${task.title}` : 'Linked learning task';
  }

  function clearLogFormErrors() {
    clearFormErrors([
      { input: dateInput, error: dateErr },
      { input: hoursInput, error: durationErr },
      { input: minutesInput, error: durationErr },
      { input: skillSelect, error: skillErr },
      { input: topicInput, error: topicErr },
      { input: summaryInput, error: summaryErr },
      { input: resourceUrlInput, error: resourceUrlErr },
      { input: evidenceUrlInput, error: evidenceUrlErr },
    ]);
  }

  function computeDurationMinutesFromInputs() {
    const rawHours = hoursInput?.value === '' ? '0' : String(hoursInput?.value ?? '0');
    const rawMinutes =
      minutesInput?.value === '' ? '0' : String(minutesInput?.value ?? '0');
    const hrs = Number(rawHours);
    const mins = Number(rawMinutes);

    if (
      !Number.isInteger(hrs) ||
      hrs < 0 ||
      hrs > 24 ||
      !Number.isInteger(mins) ||
      mins < 0 ||
      mins > 59
    ) {
      return NaN;
    }

    return hrs * 60 + mins;
  }

  function syncSkillDropdowns() {
    const { skills } = appStore.getState();

    if (skillSelect) {
      const previousValue = skillSelect.value;
      skillSelect.innerHTML = '';
      for (const skill of skills) {
        const opt = document.createElement('option');
        opt.value = skill.id;
        opt.textContent = skill.name;
        skillSelect.appendChild(opt);
      }
      if (previousValue && skills.some((s) => s.id === previousValue)) {
        skillSelect.value = previousValue;
      } else if (skills[0]) {
        skillSelect.value = skills[0].id;
      }
    }

    if (filterSkillSelect) {
      const prevFilter = filterSkillSelect.value || 'all';
      filterSkillSelect.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Skills';
      filterSkillSelect.appendChild(allOpt);

      for (const skill of skills) {
        const opt = document.createElement('option');
        opt.value = skill.id;
        opt.textContent = skill.name;
        filterSkillSelect.appendChild(opt);
      }

      filterSkillSelect.value =
        prevFilter === 'all' || skills.some((s) => s.id === prevFilter)
          ? prevFilter
          : 'all';
    }
  }

  async function refreshTasksForSkill(skillId) {
    if (!taskSelect) return;
    const { session, allTasks } = appStore.getState();
    const userId = session?.user?.id;
    const prevTaskId = taskSelect.value;

    taskSelect.innerHTML = '';
    const generalOpt = document.createElement('option');
    generalOpt.value = '';
    generalOpt.textContent = 'General study (no specific task)';
    taskSelect.appendChild(generalOpt);

    tasksForSelectedSkill = [];
    if (!userId || !skillId) return;

    const cachedTasks = allTasks
      .filter((t) => t.skill_id === skillId)
      .slice()
      .sort((a, b) => (a.deadline < b.deadline ? -1 : 1));

    if (cachedTasks.length > 0 || allTasks.length > 0) {
      tasksForSelectedSkill = cachedTasks;
    } else {
      const { tasks } = await listTasksBySkill(userId, skillId);
      tasksForSelectedSkill = tasks || [];
    }

    for (const task of tasksForSelectedSkill) {
      const opt = document.createElement('option');
      opt.value = task.id;
      opt.textContent = `Week ${task.week_number}: ${task.title} (${task.status})`;
      taskSelect.appendChild(opt);
    }

    if (prevTaskId && tasksForSelectedSkill.some((t) => t.id === prevTaskId)) {
      taskSelect.value = prevTaskId;
    }
  }

  async function handleQuickTaskStatusUpdate(task, nextStatus) {
    hideAlert(tasksAlertEl);
    const { session } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId || !task || task.status === nextStatus) return;

    const { task: updatedTask, error } = await updateTask(task.id, userId, {
      status: nextStatus,
    });
    if (error || !updatedTask) {
      showAlert(
        tasksAlertEl,
        formatDailyLogErrorMessage(error, 'update task status'),
        'error'
      );
      return;
    }

    const syncRes = await syncSkillProgressFromTasks(userId, task.skill_id);
    if (syncRes.skill && typeof onSkillProgressSynced === 'function') {
      onSkillProgressSynced(syncRes.skill);
    }

    const { planTasks, allTasks } = appStore.getState();
    appStore.setState({
      planTasks: planTasks.some((t) => t.id === updatedTask.id)
        ? planTasks.map((t) => (t.id === updatedTask.id ? updatedTask : t))
        : planTasks,
      allTasks: allTasks.some((t) => t.id === updatedTask.id)
        ? allTasks.map((t) => (t.id === updatedTask.id ? updatedTask : t))
        : [updatedTask, ...allTasks],
    });

    await refreshTasksForSkill(skillSelect?.value || task.skill_id);
    renderDailyProgress();
    onWorkspaceDataChanged?.();

    showAlert(
      tasksAlertEl,
      syncRes.skill
        ? `"${updatedTask.title}" marked as ${nextStatus}. ${syncRes.skill.name} progress is now ${syncRes.skill.progress_percentage}%.`
        : `"${updatedTask.title}" marked as ${nextStatus}.`,
      'success'
    );
  }

  function renderSkillTasksPanel() {
    if (!tasksListEl || !tasksEmptyEl) return;

    const selectedSkillId = skillSelect?.value || appStore.getState().skills[0]?.id;
    const skillName = selectedSkillId ? getSkillName(selectedSkillId) : 'Skill';
    if (tasksSkillLabelEl) {
      tasksSkillLabelEl.textContent = `Tasks associated with ${skillName}`;
    }

    const filterMode = tasksFilterSelect?.value || 'pending';
    const { allTasks } = appStore.getState();
    const skillTasks = (
      allTasks.length > 0
        ? allTasks.filter((t) => t.skill_id === selectedSkillId)
        : tasksForSelectedSkill
    )
      .slice()
      .sort((a, b) => (a.deadline < b.deadline ? -1 : 1));

    const visibleTasks =
      filterMode === 'pending'
        ? skillTasks.filter((t) => t.status !== 'Completed')
        : skillTasks;

    tasksListEl.innerHTML = '';

    if (visibleTasks.length === 0) {
      tasksEmptyEl.hidden = false;
      const hasAnyTasks = skillTasks.length > 0;
      setText(
        tasksEmptyTitleEl,
        hasAnyTasks ? 'All tasks completed' : 'No tasks for this skill yet'
      );
      setText(
        tasksEmptyTextEl,
        hasAnyTasks
          ? 'Switch the filter to "All Tasks" to review completed tasks.'
          : 'Create weekly tasks in the 12-Week Planner to update their status and track skill progress here.'
      );
      return;
    }

    tasksEmptyEl.hidden = true;

    for (const task of visibleTasks) {
      const row = document.createElement('div');
      row.className = 'daily-task-row';

      const info = document.createElement('div');
      info.className = 'daily-task-row__info';

      const title = document.createElement('div');
      title.className = 'daily-task-row__title';
      title.textContent = task.title;

      const meta = document.createElement('div');
      meta.className = 'daily-task-row__meta';
      meta.textContent = `Week ${task.week_number} · Due ${formatDate(task.deadline)}`;

      info.append(title, meta);

      const controls = document.createElement('div');
      controls.className = 'btn-group';
      controls.appendChild(
        createBadge(
          task.priority,
          PRIORITY_BADGE_VARIANT[task.priority] || 'neutral'
        )
      );
      controls.appendChild(
        createBadge(
          task.status,
          STATUS_BADGE_VARIANT[task.status] || 'neutral'
        )
      );

      if (task.status !== 'In Progress') {
        const progressBtn = document.createElement('button');
        progressBtn.type = 'button';
        progressBtn.className = 'btn btn--outline btn--sm';
        progressBtn.textContent = 'In Progress';
        progressBtn.addEventListener('click', () =>
          handleQuickTaskStatusUpdate(task, 'In Progress')
        );
        controls.appendChild(progressBtn);
      }

      if (task.status !== 'Completed') {
        const completeBtn = document.createElement('button');
        completeBtn.type = 'button';
        completeBtn.className = 'btn btn--secondary btn--sm';
        completeBtn.textContent = 'Mark Completed';
        completeBtn.addEventListener('click', () =>
          handleQuickTaskStatusUpdate(task, 'Completed')
        );
        controls.appendChild(completeBtn);
      } else {
        const reopenBtn = document.createElement('button');
        reopenBtn.type = 'button';
        reopenBtn.className = 'btn btn--ghost btn--sm';
        reopenBtn.textContent = 'Reopen';
        reopenBtn.addEventListener('click', () =>
          handleQuickTaskStatusUpdate(task, 'Not Started')
        );
        controls.appendChild(reopenBtn);
      }

      row.append(info, controls);
      tasksListEl.appendChild(row);
    }
  }

  function renderCalendar(logs) {
    if (!calendarGrid || !calendarMonthLabel) return;

    const monthDate = new Date(calendarYear, calendarMonth, 1);
    calendarMonthLabel.textContent = monthDate.toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });

    if (calendarClearBtn) {
      calendarClearBtn.hidden = !selectedDateFilter;
    }

    const logsByDate = groupLogsByDate(logs);
    const firstWeekday = monthDate.getDay();
    const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();

    calendarGrid.innerHTML = '';

    for (let i = 0; i < firstWeekday; i += 1) {
      const blank = document.createElement('div');
      blank.className = 'calendar-day calendar-day--empty';
      calendarGrid.appendChild(blank);
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const mm = String(calendarMonth + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const isoDate = `${calendarYear}-${mm}-${dd}`;
      const dayLogs = logsByDate.get(isoDate) || [];

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'calendar-day';
      if (dayLogs.length > 0) btn.classList.add('calendar-day--has-log');
      if (selectedDateFilter === isoDate) btn.classList.add('calendar-day--selected');

      const numSpan = document.createElement('span');
      numSpan.textContent = String(day);
      btn.appendChild(numSpan);

      if (dayLogs.length > 0) {
        const dot = document.createElement('span');
        dot.className = 'calendar-day__dot';
        dot.setAttribute('aria-hidden', 'true');
        btn.appendChild(dot);
        btn.title = `${dayLogs.length} session(s) on ${isoDate}`;
      }

      btn.addEventListener('click', () => {
        selectedDateFilter = selectedDateFilter === isoDate ? null : isoDate;
        if (filterDateInput) {
          filterDateInput.value = selectedDateFilter || '';
        }
        renderDailyProgress();
      });

      calendarGrid.appendChild(btn);
    }
  }

  function openDeleteLogModal(log) {
    if (!deleteModalBackdrop || !log) return;
    pendingDeleteLog = log;
    hideAlert(deleteLogAlertEl);
    setText(deleteLogTopicEl, log.topic_learned);
    deleteModalBackdrop.hidden = false;
  }

  function closeDeleteLogModal() {
    pendingDeleteLog = null;
    if (deleteModalBackdrop) deleteModalBackdrop.hidden = true;
  }

  function openDetailModal(log) {
    if (!detailModalBackdrop || !detailBodyEl || !log) return;
    activeDetailLog = log;
    setText(detailTitleEl, log.topic_learned);
    setText(
      detailMetaEl,
      `${getSkillName(log.skill_id)} · ${formatDate(log.log_date)} · ${formatDuration(log.duration_minutes)}`
    );

    detailBodyEl.innerHTML = '';

    const metaRow = document.createElement('div');
    metaRow.className = 'btn-group';
    metaRow.appendChild(createBadge(getSkillName(log.skill_id), 'cream'));
    metaRow.appendChild(
      createBadge(
        log.task_status,
        STATUS_BADGE_VARIANT[log.task_status] || 'neutral'
      )
    );
    const taskTitle = getTaskTitle(log.task_id);
    if (taskTitle) {
      metaRow.appendChild(createBadge(taskTitle, 'neutral'));
    }
    detailBodyEl.appendChild(metaRow);

    const summaryCard = document.createElement('div');
    summaryCard.className = 'status-item';
    const summaryLabel = document.createElement('div');
    summaryLabel.className = 'skill-meta-item__label';
    summaryLabel.textContent = 'Learning Summary';
    const summaryText = document.createElement('p');
    summaryText.className = 'log-card__summary';
    summaryText.style.marginTop = '0.375rem';
    summaryText.textContent = log.summary;
    summaryCard.append(summaryLabel, summaryText);
    detailBodyEl.appendChild(summaryCard);

    if (log.difficulties) {
      const diffBlock = document.createElement('div');
      diffBlock.className = 'log-card__difficulties';
      diffBlock.textContent = `Difficulties faced: ${log.difficulties}`;
      detailBodyEl.appendChild(diffBlock);
    }

    const resourceLink = createExternalLink(log.resource_url, 'Open Learning Resource');
    const evidenceLink = createExternalLink(
      log.evidence_url,
      'Open Project / GitHub Evidence'
    );
    if (resourceLink || evidenceLink) {
      const linksRow = document.createElement('div');
      linksRow.className = 'log-card__links';
      if (resourceLink) linksRow.appendChild(resourceLink);
      if (evidenceLink) linksRow.appendChild(evidenceLink);
      detailBodyEl.appendChild(linksRow);
    }

    detailModalBackdrop.hidden = false;
  }

  function closeDetailModal() {
    activeDetailLog = null;
    if (detailModalBackdrop) detailModalBackdrop.hidden = true;
  }

  async function startEditLog(log) {
    if (!log) return;
    hideAlert(alertEl);
    clearLogFormErrors();

    if (logIdInput) logIdInput.value = log.id;
    if (dateInput) dateInput.value = log.log_date;

    const totalMins = Number(log.duration_minutes || 0);
    if (hoursInput) hoursInput.value = String(Math.floor(totalMins / 60));
    if (minutesInput) minutesInput.value = String(totalMins % 60);

    if (skillSelect) skillSelect.value = log.skill_id;
    await refreshTasksForSkill(log.skill_id);
    if (taskSelect) taskSelect.value = log.task_id || '';
    if (topicInput) topicInput.value = log.topic_learned || '';
    if (taskStatusSelect) taskStatusSelect.value = log.task_status || 'In Progress';
    if (summaryInput) summaryInput.value = log.summary || '';
    if (difficultiesInput) difficultiesInput.value = log.difficulties || '';
    if (resourceUrlInput) resourceUrlInput.value = log.resource_url || '';
    if (evidenceUrlInput) evidenceUrlInput.value = log.evidence_url || '';

    setText(formTitleEl, 'Edit Daily Learning Record');
    setText(
      formSubtitleEl,
      'Update session details, duration, notes, or linked task progress.'
    );
    setText(submitBtn, 'Save Changes');
    if (cancelEditBtn) cancelEditBtn.hidden = false;

    form?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    topicInput?.focus();
  }

  function resetFormDefaults() {
    form?.reset();
    clearLogFormErrors();
    if (logIdInput) logIdInput.value = '';
    if (dateInput) dateInput.value = getTodayIsoDate();
    if (hoursInput) hoursInput.value = '0';
    if (minutesInput) minutesInput.value = '30';
    if (taskStatusSelect) taskStatusSelect.value = 'In Progress';
    setText(formTitleEl, 'Add Daily Learning Record');
    setText(
      formSubtitleEl,
      'Updating a task status recalculates skill progress automatically'
    );
    setText(submitBtn, 'Save Daily Record');
    if (cancelEditBtn) cancelEditBtn.hidden = true;

    syncSkillDropdowns();
    if (skillSelect?.value) {
      refreshTasksForSkill(skillSelect.value);
    }
  }

  function renderLogList(logs) {
    if (!logsListEl || !logsEmptyEl) return;

    const searchQuery = (searchLogsInput?.value || '').trim().toLowerCase();
    const skillFilterId = filterSkillSelect?.value || 'all';
    const activeDate = selectedDateFilter || filterDateInput?.value || '';

    const hasFilters = Boolean(
      searchQuery || skillFilterId !== 'all' || activeDate
    );
    if (clearFiltersBtn) clearFiltersBtn.hidden = !hasFilters;

    const filteredLogs = logs.filter((log) => {
      if (skillFilterId !== 'all' && log.skill_id !== skillFilterId) {
        return false;
      }
      if (activeDate && log.log_date !== activeDate) {
        return false;
      }
      if (searchQuery) {
        const haystack = `${log.topic_learned} ${log.summary} ${log.difficulties || ''} ${getSkillName(log.skill_id)}`.toLowerCase();
        if (!haystack.includes(searchQuery)) {
          return false;
        }
      }
      return true;
    });

    if (filterSubtitle) {
      if (activeDate && searchQuery) {
        filterSubtitle.textContent = `Showing matches for "${searchLogsInput.value.trim()}" on ${formatDate(activeDate)}`;
      } else if (activeDate) {
        filterSubtitle.textContent = `Showing records for ${formatDate(activeDate)}`;
      } else if (searchQuery) {
        filterSubtitle.textContent = `Showing matches for "${searchLogsInput.value.trim()}"`;
      } else {
        filterSubtitle.textContent = 'All recorded learning sessions, newest first';
      }
    }

    logsListEl.innerHTML = '';

    if (filteredLogs.length === 0) {
      logsEmptyEl.hidden = false;
      const filtering = hasFilters && logs.length > 0;
      setText(
        logsEmptyTitleEl,
        filtering ? 'No matching learning records' : 'No learning records yet'
      );
      setText(
        logsEmptyTextEl,
        filtering
          ? 'Try adjusting your search keywords, skill filter, or selected date.'
          : 'Log what you learned today using the form to start building your chronological study history.'
      );
      return;
    }

    logsEmptyEl.hidden = true;

    for (const log of filteredLogs) {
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
          STATUS_BADGE_VARIANT[log.task_status] || 'neutral'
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

      const resourceLink = createExternalLink(log.resource_url, 'Resource Link');
      const evidenceLink = createExternalLink(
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

      const footer = document.createElement('div');
      footer.className = 'log-card__footer';

      const taskNote = document.createElement('span');
      taskNote.className = 'table-cell-sub';
      taskNote.textContent = log.task_id
        ? getTaskTitle(log.task_id)
        : 'General skill study';

      const actions = document.createElement('div');
      actions.className = 'btn-group';

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'btn btn--ghost btn--sm';
      detailBtn.textContent = 'View Details';
      detailBtn.addEventListener('click', () => openDetailModal(log));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn--outline btn--sm';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => startEditLog(log));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn--danger-outline btn--sm';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => openDeleteLogModal(log));

      actions.append(detailBtn, editBtn, deleteBtn);
      footer.append(taskNote, actions);
      card.appendChild(footer);
      logsListEl.appendChild(card);
    }
  }

  function renderDailyProgress() {
    const { skills, dailyLogs, dailyLogsLoading } = appStore.getState();
    syncSkillDropdowns();

    if (noSkillsEl) noSkillsEl.hidden = skills.length > 0;
    if (workspaceEl) workspaceEl.hidden = skills.length === 0;
    if (logsLoadingEl) logsLoadingEl.hidden = !dailyLogsLoading;

    const stats = calculateDailyLogStats(dailyLogs);
    setText(qs('#daily-kpi-count'), String(stats.totalSessions));
    setText(qs('#daily-kpi-time'), formatDuration(stats.totalMinutes));
    setText(qs('#daily-kpi-days'), String(stats.activeDays));

    const selectedSkillId = skillSelect?.value || skills[0]?.id;
    const selectedSkill = skills.find((s) => s.id === selectedSkillId);
    setText(
      qs('#daily-kpi-skill-progress'),
      `${selectedSkill?.progress_percentage ?? 0}%`
    );

    renderSkillTasksPanel();
    renderCalendar(dailyLogs);
    renderLogList(dailyLogs);
  }

  async function loadDailyLogs(userId) {
    if (!userId) {
      appStore.setState({ dailyLogs: [], dailyLogsLoading: false });
      renderDailyProgress();
      return [];
    }

    appStore.setState({ dailyLogsLoading: true });
    renderDailyProgress();

    const { logs, error } = await listDailyLogs(userId);
    appStore.setState({ dailyLogs: logs, dailyLogsLoading: false });

    if (error) {
      showAlert(
        alertEl,
        formatDailyLogErrorMessage(error, 'load daily learning records'),
        'error'
      );
    }

    syncSkillDropdowns();
    if (skillSelect?.value) {
      await refreshTasksForSkill(skillSelect.value);
    }
    renderDailyProgress();
    return logs;
  }

  if (dateInput) dateInput.value = getTodayIsoDate();

  qs('#daily-scroll-to-form-btn')?.addEventListener('click', () => {
    form?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    topicInput?.focus();
  });

  skillSelect?.addEventListener('change', async () => {
    hideAlert(tasksAlertEl);
    await refreshTasksForSkill(skillSelect.value);
    renderDailyProgress();
  });

  taskSelect?.addEventListener('change', () => {
    const chosenTask = tasksForSelectedSkill.find(
      (t) => t.id === taskSelect.value
    );
    if (chosenTask) {
      if (taskStatusSelect) taskStatusSelect.value = chosenTask.status;
      if (topicInput && !topicInput.value.trim()) {
        topicInput.value = chosenTask.title;
      }
    }
  });

  tasksFilterSelect?.addEventListener('change', renderSkillTasksPanel);
  searchLogsInput?.addEventListener('input', renderDailyProgress);
  filterSkillSelect?.addEventListener('change', renderDailyProgress);
  filterDateInput?.addEventListener('change', () => {
    selectedDateFilter = filterDateInput.value || null;
    renderDailyProgress();
  });

  clearFiltersBtn?.addEventListener('click', () => {
    if (searchLogsInput) searchLogsInput.value = '';
    if (filterSkillSelect) filterSkillSelect.value = 'all';
    if (filterDateInput) filterDateInput.value = '';
    selectedDateFilter = null;
    renderDailyProgress();
  });

  calendarPrevBtn?.addEventListener('click', () => {
    calendarMonth -= 1;
    if (calendarMonth < 0) {
      calendarMonth = 11;
      calendarYear -= 1;
    }
    renderDailyProgress();
  });

  calendarNextBtn?.addEventListener('click', () => {
    calendarMonth += 1;
    if (calendarMonth > 11) {
      calendarMonth = 0;
      calendarYear += 1;
    }
    renderDailyProgress();
  });

  calendarClearBtn?.addEventListener('click', () => {
    selectedDateFilter = null;
    if (filterDateInput) filterDateInput.value = '';
    renderDailyProgress();
  });

  cancelEditBtn?.addEventListener('click', () => {
    hideAlert(alertEl);
    resetFormDefaults();
  });

  resetBtn?.addEventListener('click', () => {
    hideAlert(alertEl);
    resetFormDefaults();
  });

  // Delete Confirmation Modal Listeners
  deleteLogCancelBtn?.addEventListener('click', closeDeleteLogModal);
  deleteModalBackdrop?.addEventListener('click', (event) => {
    if (event.target === deleteModalBackdrop) closeDeleteLogModal();
  });

  deleteLogConfirmBtn?.addEventListener('click', async () => {
    if (!pendingDeleteLog) return;
    hideAlert(deleteLogAlertEl);

    const { session, dailyLogs } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId) return;

    const targetLog = pendingDeleteLog;
    setButtonLoading(deleteLogConfirmBtn, true, 'Deleting...', 'Delete Record');
    const { error } = await deleteDailyLog(targetLog.id, userId);
    setButtonLoading(deleteLogConfirmBtn, false, 'Deleting...', 'Delete Record');

    if (error) {
      showAlert(
        deleteLogAlertEl,
        formatDailyLogErrorMessage(error, 'delete this learning record'),
        'error'
      );
      return;
    }

    const nextLogs = dailyLogs.filter((item) => item.id !== targetLog.id);
    appStore.setState({ dailyLogs: nextLogs });
    if (logIdInput?.value === targetLog.id) {
      resetFormDefaults();
    }
    closeDeleteLogModal();
    renderDailyProgress();
    onWorkspaceDataChanged?.();
    showAlert(
      alertEl,
      `"${targetLog.topic_learned}" was deleted from your learning history.`,
      'success'
    );
  });

  // Detail Modal Listeners
  detailCloseBtn?.addEventListener('click', closeDetailModal);
  detailDoneBtn?.addEventListener('click', closeDetailModal);
  detailModalBackdrop?.addEventListener('click', (event) => {
    if (event.target === detailModalBackdrop) closeDetailModal();
  });
  detailEditBtn?.addEventListener('click', async () => {
    const logToEdit = activeDetailLog;
    closeDetailModal();
    if (logToEdit) {
      await startEditLog(logToEdit);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeDeleteLogModal();
      closeDetailModal();
    }
  });

  // Form Submit (Create or Update Daily Record)
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(alertEl);
    clearLogFormErrors();

    const { session, dailyLogs } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId) {
      showAlert(alertEl, 'You must be signed in to save a learning log.', 'error');
      return;
    }

    const durationMinutes = computeDurationMinutesFromInputs();
    const editingId = logIdInput?.value || '';

    const payload = {
      logDate: dateInput?.value || '',
      skillId: skillSelect?.value || '',
      taskId: taskSelect?.value || null,
      topicLearned: topicInput?.value || '',
      durationMinutes: Number.isNaN(durationMinutes) ? '' : durationMinutes,
      taskStatus: taskStatusSelect?.value || 'In Progress',
      summary: summaryInput?.value || '',
      difficulties: difficultiesInput?.value || '',
      resourceUrl: resourceUrlInput?.value || '',
      evidenceUrl: evidenceUrlInput?.value || '',
    };

    const validation = validateDailyLogForm(payload);
    if (Number.isNaN(durationMinutes)) {
      validation.isValid = false;
      validation.errors.durationMinutes =
        'Enter whole numbers for hours (0–24) and minutes (0–59), totaling 1–1440 minutes.';
    }

    if (!validation.isValid) {
      setFieldError(dateInput, dateErr, validation.errors.logDate);
      if (validation.errors.durationMinutes) {
        setFieldError(hoursInput, durationErr, validation.errors.durationMinutes);
        minutesInput?.classList.add('input--error');
      }
      setFieldError(skillSelect, skillErr, validation.errors.skillId);
      setFieldError(topicInput, topicErr, validation.errors.topicLearned);
      setFieldError(summaryInput, summaryErr, validation.errors.summary);
      setFieldError(
        resourceUrlInput,
        resourceUrlErr,
        validation.errors.resourceUrl
      );
      setFieldError(
        evidenceUrlInput,
        evidenceUrlErr,
        validation.errors.evidenceUrl
      );
      return;
    }

    const idleLabel = editingId ? 'Save Changes' : 'Save Daily Record';
    setButtonLoading(submitBtn, true, 'Saving...', idleLabel);

    const result = editingId
      ? await updateDailyLog(editingId, userId, payload, dailyLogs)
      : await createDailyLog(userId, payload, dailyLogs);

    setButtonLoading(submitBtn, false, 'Saving...', idleLabel);

    if (result.error || !result.log) {
      showAlert(
        alertEl,
        formatDailyLogErrorMessage(
          result.error,
          editingId ? 'update this learning record' : 'save this learning record'
        ),
        'error'
      );
      return;
    }

    const nextLogs = editingId
      ? dailyLogs.map((item) => (item.id === editingId ? result.log : item))
      : [result.log, ...dailyLogs];
    appStore.setState({ dailyLogs: nextLogs });

    if (result.syncedSkill && typeof onSkillProgressSynced === 'function') {
      onSkillProgressSynced(result.syncedSkill);
    }

    if (result.updatedTask) {
      const { planTasks, allTasks } = appStore.getState();
      appStore.setState({
        planTasks: planTasks.some((t) => t.id === result.updatedTask.id)
          ? planTasks.map((t) =>
              t.id === result.updatedTask.id ? result.updatedTask : t
            )
          : planTasks,
        allTasks: allTasks.map((t) =>
          t.id === result.updatedTask.id ? result.updatedTask : t
        ),
      });
      await refreshTasksForSkill(payload.skillId);
    }

    resetFormDefaults();
    renderDailyProgress();
    onWorkspaceDataChanged?.();
    showAlert(
      alertEl,
      result.syncedSkill
        ? `${editingId ? 'Learning record updated' : 'Learning record saved'} and ${result.syncedSkill.name} progress updated to ${result.syncedSkill.progress_percentage}%.`
        : editingId
          ? 'Daily learning record updated.'
          : 'Daily learning record saved.',
      'success'
    );
  });

  return {
    loadDailyLogs,
    renderDailyProgress,
    refreshTasksForSkill,
    clearDailyLogs: () => {
      selectedDateFilter = null;
      if (searchLogsInput) searchLogsInput.value = '';
      if (filterDateInput) filterDateInput.value = '';
      resetFormDefaults();
      appStore.setState({ dailyLogs: [], dailyLogsLoading: false });
      renderDailyProgress();
    },
  };
}
