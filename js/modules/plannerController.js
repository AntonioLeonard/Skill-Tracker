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
  calculatePlanStats,
  calculateWeekStats,
  computeCurrentActiveWeek,
  computePlanTargetDate,
  computeWeekDateRange,
  countRemainingWeeks,
  createLearningPlan,
  createTask,
  deleteTask,
  formatPlannerErrorMessage,
  getPlanBySkill,
  getUpcomingTasks,
  getWeekDetailsSummary,
  saveWeekDetails,
  updateLearningPlan,
  updateTask,
} from '../services/plannerService.js';
import { syncSkillProgressFromTasks } from '../services/skillService.js';
import {
  TASK_STATUSES,
  validateLearningPlanForm,
  validateTaskForm,
} from '../utils/validators.js';
import { applyRealtimeRecordChange } from './dashboardMetrics.js';

const PRIORITY_BADGE_VARIANT = {
  High: 'gold',
  Medium: 'primary',
  Low: 'cream',
};

const WEEK_STATUS_BADGE_VARIANT = {
  'Not Started': 'neutral',
  'In Progress': 'primary',
  Completed: 'gold',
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

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function getOffsetIsoDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function createBadge(text, variant) {
  const span = document.createElement('span');
  span.className = `badge badge--${variant}`;
  span.textContent = text;
  return span;
}

/**
 * Wires the 12-Week Learning Planner view, Plan Overview, Expandable 12-Week Roadmap,
 * week navigation, titles/objectives/topics, task CRUD modals, and upcoming deadlines.
 */
export function initPlannerController({
  onNavigate,
  onSkillProgressSynced,
  onWorkspaceDataChanged,
} = {}) {
  const skillSelect = qs('#planner-skill-select');
  const addTaskTopBtn = qs('#planner-add-task-top-btn');
  const plannerAlert = qs('#planner-alert');
  const loadingEl = qs('#planner-loading-state');
  const noSkillsEl = qs('#planner-no-skills');
  const createCardEl = qs('#planner-create-card');
  const workspaceEl = qs('#planner-workspace');

  // Create Plan Form
  const createForm = qs('#planner-create-form');
  const planTitleInput = qs('#planner-title-input');
  const planStartInput = qs('#planner-start-date-input');
  const planTargetInput = qs('#planner-target-date-input');
  const planObjectiveInput = qs('#planner-plan-objective-input');
  const createPlanBtn = qs('#planner-create-btn');

  // Edit Plan Form
  const editPlanBtn = qs('#planner-edit-plan-btn');
  const editPlanForm = qs('#planner-edit-plan-form');
  const editPlanTitleInput = qs('#planner-edit-title-input');
  const editPlanStartInput = qs('#planner-edit-start-input');
  const editPlanTargetInput = qs('#planner-edit-target-input');
  const editPlanObjectiveInput = qs('#planner-edit-objective-input');
  const editPlanSaveBtn = qs('#planner-edit-plan-save-btn');
  const editPlanCancelBtn = qs('#planner-edit-plan-cancel-btn');

  // Timeline & Week Navigation
  const timelineGrid = qs('#planner-timeline-grid');
  const prevWeekBtn = qs('#planner-prev-week-btn');
  const nextWeekBtn = qs('#planner-next-week-btn');
  const allWeeksListEl = qs('#planner-all-weeks-list');

  // Objective & Topics
  const objectiveForm = qs('#planner-objective-form');
  const weekTitleInput = qs('#planner-week-title-input');
  const objectiveInput = qs('#planner-objective-input');
  const objectiveStatusEl = qs('#planner-objective-status');
  const saveObjectiveBtn = qs('#planner-save-objective-btn');

  const topicForm = qs('#planner-topic-form');
  const topicInput = qs('#planner-topic-input');
  const topicListEl = qs('#planner-topic-list');
  const topicEmptyEl = qs('#planner-topic-empty');

  // Tasks & Upcoming
  const weekTasksListEl = qs('#planner-week-tasks-list');
  const weekTasksEmptyEl = qs('#planner-week-tasks-empty');
  const upcomingListEl = qs('#planner-upcoming-list');
  const upcomingEmptyEl = qs('#planner-upcoming-empty');

  // Task Modal Elements
  const taskModalBackdrop = qs('#task-modal-backdrop');
  const taskModalTitle = qs('#task-modal-title');
  const taskModalSubtitle = qs('#task-modal-subtitle');
  const taskModalAlert = qs('#task-modal-alert');
  const taskForm = qs('#task-form');
  const taskIdInput = qs('#task-id-input');
  const taskTitleInput = qs('#task-title-input');
  const taskDescInput = qs('#task-description-input');
  const taskSkillSelect = qs('#task-skill-select');
  const taskWeekSelect = qs('#task-week-select');
  const taskPlannedInput = qs('#task-planned-date-input');
  const taskDeadlineInput = qs('#task-deadline-input');
  const taskPrioritySelect = qs('#task-priority-select');
  const taskStatusSelect = qs('#task-status-select');
  const taskSubmitBtn = qs('#task-modal-submit');

  const taskTitleErr = qs('#task-title-error');
  const taskSkillErr = qs('#task-skill-error');
  const taskWeekErr = qs('#task-week-error');
  const taskPlannedErr = qs('#task-planned-date-error');
  const taskDeadlineErr = qs('#task-deadline-error');

  // Delete Task Modal Elements
  const deleteTaskBackdrop = qs('#delete-task-modal-backdrop');
  const deleteTaskNameEl = qs('#delete-task-name');
  const deleteTaskAlert = qs('#delete-task-modal-alert');
  const deleteTaskConfirmBtn = qs('#delete-task-modal-confirm');

  let pendingDeleteTask = null;

  function getSelectedSkill() {
    const { skills, plannerSkillId } = appStore.getState();
    return skills.find((s) => s.id === plannerSkillId) || null;
  }

  function getSkillNameById(skillId) {
    const { skills } = appStore.getState();
    return skills.find((s) => s.id === skillId)?.name || 'Skill';
  }

  function getActiveWeekRecord() {
    const { planWeeks, selectedWeek } = appStore.getState();
    return planWeeks.find((w) => w.week_number === selectedWeek) || null;
  }

  function getWeekTitle(weekRecord, weekNum) {
    const customTitle = (weekRecord?.title || '').trim();
    if (customTitle) return customTitle;
    const objectivePreview = (weekRecord?.objective || '').trim();
    if (objectivePreview) {
      return objectivePreview.length > 48
        ? `${objectivePreview.slice(0, 45)}...`
        : objectivePreview;
    }
    return `Week ${weekNum} Focus`;
  }

  function syncSkillOptions() {
    const { skills, plannerSkillId } = appStore.getState();

    for (const selectEl of [skillSelect, taskSkillSelect]) {
      if (!selectEl) continue;
      selectEl.innerHTML = '';
      for (const skill of skills) {
        const opt = document.createElement('option');
        opt.value = skill.id;
        opt.textContent = `${skill.name} (${skill.category})`;
        selectEl.appendChild(opt);
      }
      if (plannerSkillId && skills.some((s) => s.id === plannerSkillId)) {
        selectEl.value = plannerSkillId;
      }
    }
  }

  function clearTaskErrors() {
    clearFormErrors([
      { input: taskTitleInput, error: taskTitleErr },
      { input: taskSkillSelect, error: taskSkillErr },
      { input: taskWeekSelect, error: taskWeekErr },
      { input: taskPlannedInput, error: taskPlannedErr },
      { input: taskDeadlineInput, error: taskDeadlineErr },
    ]);
  }

  function openTaskModal(task = null, targetWeekOverride = null) {
    if (!taskModalBackdrop || !taskForm) return;
    hideAlert(taskModalAlert);
    clearTaskErrors();
    syncSkillOptions();

    const { plannerSkillId, selectedWeek, activePlan } = appStore.getState();
    const isEditing = Boolean(task);

    if (isEditing) {
      setText(taskModalTitle, 'Edit Learning Task');
      setText(
        taskModalSubtitle,
        'Update task details, deadline, priority, or completion status.'
      );
      setText(taskSubmitBtn, 'Save Changes');

      taskIdInput.value = task.id;
      taskTitleInput.value = task.title;
      taskDescInput.value = task.description || '';
      taskSkillSelect.value = task.skill_id;
      taskSkillSelect.disabled = true;
      taskWeekSelect.value = String(task.week_number);
      taskPlannedInput.value = task.planned_date;
      taskDeadlineInput.value = task.deadline;
      taskPrioritySelect.value = task.priority;
      taskStatusSelect.value = task.status;
    } else {
      const targetWeek = targetWeekOverride || selectedWeek || 1;
      const { weekStart, weekDeadline } = activePlan?.start_date
        ? computeWeekDateRange(activePlan.start_date, targetWeek)
        : { weekStart: getTodayIsoDate(), weekDeadline: getOffsetIsoDate(7) };

      setText(taskModalTitle, 'Add Learning Task');
      setText(
        taskModalSubtitle,
        'Assign a task to a week with a planned date, deadline, and priority.'
      );
      setText(taskSubmitBtn, 'Save Task');

      taskForm.reset();
      taskIdInput.value = '';
      if (plannerSkillId) taskSkillSelect.value = plannerSkillId;
      taskSkillSelect.disabled = Boolean(plannerSkillId);
      taskWeekSelect.value = String(targetWeek);
      taskPlannedInput.value = weekStart || getTodayIsoDate();
      taskDeadlineInput.value = weekDeadline || getOffsetIsoDate(7);
      taskPrioritySelect.value = 'Medium';
      taskStatusSelect.value = 'Not Started';
    }

    taskModalBackdrop.hidden = false;
    taskTitleInput?.focus();
  }

  function closeTaskModal() {
    if (taskModalBackdrop) taskModalBackdrop.hidden = true;
  }

  function openDeleteTaskModal(task) {
    if (!deleteTaskBackdrop || !task) return;
    pendingDeleteTask = task;
    hideAlert(deleteTaskAlert);
    setText(deleteTaskNameEl, task.title);
    deleteTaskBackdrop.hidden = false;
  }

  function closeDeleteTaskModal() {
    pendingDeleteTask = null;
    if (deleteTaskBackdrop) deleteTaskBackdrop.hidden = true;
  }

  async function handleTaskStatusChange(task, nextStatus) {
    const { session, planTasks } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId || !TASK_STATUSES.includes(nextStatus)) return;

    const { task: updated, error } = await updateTask(task.id, userId, {
      status: nextStatus,
    });

    if (error) {
      showAlert(
        plannerAlert,
        formatPlannerErrorMessage(error, 'update task status'),
        'error'
      );
      renderPlanner();
      return;
    }

    const nextTasks = planTasks.map((t) => (t.id === updated.id ? updated : t));
    const nextAllTasks = applyRealtimeRecordChange(
      appStore.getState().allTasks,
      'UPDATE',
      updated
    );
    appStore.setState({ planTasks: nextTasks, allTasks: nextAllTasks });
    renderPlanner();
    onWorkspaceDataChanged?.();

    const syncRes = await syncSkillProgressFromTasks(userId, updated.skill_id);
    if (syncRes.skill && typeof onSkillProgressSynced === 'function') {
      onSkillProgressSynced(syncRes.skill);
    }
  }

  function renderTimeline(planWeeks, planTasks, selectedWeek) {
    if (!timelineGrid) return;
    timelineGrid.innerHTML = '';

    for (let weekNum = 1; weekNum <= 12; weekNum += 1) {
      const weekRecord = planWeeks.find((w) => w.week_number === weekNum);
      const stats = calculateWeekStats(planTasks, weekNum);
      const topicsCount = Array.isArray(weekRecord?.topics)
        ? weekRecord.topics.length
        : 0;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'week-card';
      if (weekNum === selectedWeek) btn.classList.add('is-active');
      if (stats.total > 0 && stats.completed === stats.total) {
        btn.classList.add('week-card--complete');
      }

      const top = document.createElement('div');
      top.className = 'week-card__top';

      const numSpan = document.createElement('span');
      numSpan.className = 'week-card__num';
      numSpan.textContent = `Week ${weekNum}`;

      const countSpan = document.createElement('span');
      countSpan.className = 'week-card__count';
      countSpan.textContent = `${stats.completed}/${stats.total}`;

      top.append(numSpan, countSpan);

      const meta = document.createElement('span');
      meta.className = 'week-card__meta';
      meta.textContent =
        (weekRecord?.title || '').trim() ||
        weekRecord?.objective?.trim() ||
        `${topicsCount} topic(s)`;

      const miniBar = document.createElement('div');
      miniBar.className = 'week-mini-bar';
      const miniFill = document.createElement('div');
      miniFill.className = 'week-mini-bar__fill';
      miniFill.style.width = `${stats.percentage}%`;
      miniBar.appendChild(miniFill);

      btn.append(top, meta, miniBar);
      btn.addEventListener('click', () => {
        appStore.setState({ selectedWeek: weekNum });
        renderPlanner();
      });

      timelineGrid.appendChild(btn);
    }
  }

  function renderTopics(weekRecord) {
    if (!topicListEl || !topicEmptyEl) return;
    const topics = Array.isArray(weekRecord?.topics) ? weekRecord.topics : [];
    topicListEl.innerHTML = '';
    topicEmptyEl.hidden = topics.length > 0;

    topics.forEach((topicText, index) => {
      const pill = document.createElement('span');
      pill.className = 'topic-pill';

      const textSpan = document.createElement('span');
      textSpan.textContent = topicText;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'topic-pill__remove';
      removeBtn.setAttribute('aria-label', `Remove topic ${topicText}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', async () => {
        const { session, planWeeks } = appStore.getState();
        const userId = session?.user?.id;
        if (!userId || !weekRecord) return;

        const nextTopics = topics.filter((_, i) => i !== index);
        const { week: updated, error } = await saveWeekDetails(
          weekRecord.id,
          userId,
          { topics: nextTopics }
        );
        if (error) {
          showAlert(
            plannerAlert,
            formatPlannerErrorMessage(error, 'remove topic'),
            'error'
          );
          return;
        }
        const nextWeeks = planWeeks.map((w) =>
          w.id === updated.id ? updated : w
        );
        appStore.setState({ planWeeks: nextWeeks });
        renderPlanner();
      });

      pill.append(textSpan, removeBtn);
      topicListEl.appendChild(pill);
    });
  }

  function renderWeekTasks(planTasks, selectedWeek) {
    if (!weekTasksListEl || !weekTasksEmptyEl) return;
    const weekTasks = planTasks.filter((t) => t.week_number === selectedWeek);
    weekTasksListEl.innerHTML = '';

    if (weekTasks.length === 0) {
      weekTasksEmptyEl.hidden = false;
      return;
    }

    weekTasksEmptyEl.hidden = true;

    for (const task of weekTasks) {
      const card = document.createElement('article');
      card.className = 'task-card';
      if (task.status === 'Completed') {
        card.classList.add('task-card--completed');
      }

      const header = document.createElement('div');
      header.className = 'task-card__header';

      const titleBlock = document.createElement('div');
      const title = document.createElement('h4');
      title.className = 'task-card__title';
      if (task.status === 'Completed') {
        title.classList.add('task-card__title--done');
      }
      title.textContent = task.title;
      titleBlock.appendChild(title);

      if (task.description) {
        const desc = document.createElement('p');
        desc.className = 'task-card__desc';
        desc.textContent = task.description;
        titleBlock.appendChild(desc);
      }

      const badges = document.createElement('div');
      badges.className = 'btn-group';
      badges.appendChild(
        createBadge(
          `${task.priority} Priority`,
          PRIORITY_BADGE_VARIANT[task.priority] || 'neutral'
        )
      );
      badges.appendChild(
        createBadge(getSkillNameById(task.skill_id), 'cream')
      );

      header.append(titleBlock, badges);

      const meta = document.createElement('div');
      meta.className = 'task-card__meta';
      const metaItems = [
        `Week ${task.week_number}`,
        `Planned: ${formatDate(task.planned_date)}`,
        `Deadline: ${formatDate(task.deadline)}`,
      ];
      for (const text of metaItems) {
        const span = document.createElement('span');
        span.textContent = text;
        meta.appendChild(span);
      }

      const footer = document.createElement('div');
      footer.className = 'task-card__footer';

      const statusSelect = document.createElement('select');
      statusSelect.className = 'select task-status-select';
      statusSelect.setAttribute('aria-label', `Status for ${task.title}`);
      for (const statusOpt of TASK_STATUSES) {
        const opt = document.createElement('option');
        opt.value = statusOpt;
        opt.textContent = statusOpt;
        statusSelect.appendChild(opt);
      }
      statusSelect.value = task.status;
      statusSelect.addEventListener('change', (e) => {
        handleTaskStatusChange(task, e.target.value);
      });

      const actions = document.createElement('div');
      actions.className = 'btn-group';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn--outline btn--sm';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openTaskModal(task));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn--danger-outline btn--sm';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => openDeleteTaskModal(task));

      actions.append(editBtn, deleteBtn);
      footer.append(statusSelect, actions);

      card.append(header, meta, footer);
      weekTasksListEl.appendChild(card);
    }
  }

  function renderAllWeeksRoadmap(activePlan, planWeeks, planTasks, selectedWeek) {
    if (!allWeeksListEl || !activePlan) return;
    allWeeksListEl.innerHTML = '';

    for (let weekNum = 1; weekNum <= 12; weekNum += 1) {
      const weekRecord = planWeeks.find((w) => w.week_number === weekNum);
      const summary = getWeekDetailsSummary(planTasks, weekNum);
      const weekTasks = planTasks.filter((t) => t.week_number === weekNum);
      const topics = Array.isArray(weekRecord?.topics) ? weekRecord.topics : [];
      const { weekDeadline } = computeWeekDateRange(activePlan.start_date, weekNum);

      const details = document.createElement('details');
      details.className = 'roadmap-week';
      if (weekNum === selectedWeek) {
        details.open = true;
      }

      const summaryEl = document.createElement('summary');
      summaryEl.className = 'roadmap-week__summary';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'roadmap-week__title-group';

      const titleLine = document.createElement('span');
      titleLine.className = 'roadmap-week__title';
      titleLine.textContent = `Week ${weekNum} — ${getWeekTitle(weekRecord, weekNum)}`;

      const metaLine = document.createElement('span');
      metaLine.className = 'roadmap-week__meta';
      metaLine.textContent = `Deadline: ${formatDate(weekDeadline)} · ${topics.length} topic(s) · ${summary.completed}/${summary.total} tasks completed`;

      titleGroup.append(titleLine, metaLine);

      const rightGroup = document.createElement('div');
      rightGroup.className = 'roadmap-week__right';
      rightGroup.appendChild(
        createBadge(
          summary.status,
          WEEK_STATUS_BADGE_VARIANT[summary.status] || 'neutral'
        )
      );

      const progressWrap = document.createElement('div');
      progressWrap.className = 'roadmap-week__progress progress';
      const pHeader = document.createElement('div');
      pHeader.className = 'progress__header';
      const pVal = document.createElement('span');
      pVal.className = 'progress__value';
      pVal.textContent = `${summary.percentage}%`;
      pHeader.appendChild(pVal);

      const track = document.createElement('div');
      track.className = 'progress__track';
      const fill = document.createElement('div');
      fill.className =
        summary.status === 'Completed'
          ? 'progress__fill progress__fill--gold'
          : 'progress__fill';
      fill.style.width = `${summary.percentage}%`;
      track.appendChild(fill);
      progressWrap.append(pHeader, track);

      rightGroup.appendChild(progressWrap);
      summaryEl.append(titleGroup, rightGroup);
      details.appendChild(summaryEl);

      const body = document.createElement('div');
      body.className = 'roadmap-week__body';

      const objPara = document.createElement('p');
      objPara.className = 'table-cell-sub';
      objPara.textContent = weekRecord?.objective?.trim()
        ? `Objective: ${weekRecord.objective.trim()}`
        : 'Objective: No weekly learning objective set yet.';
      body.appendChild(objPara);

      if (topics.length > 0) {
        const topicsRow = document.createElement('div');
        topicsRow.className = 'topic-list';
        for (const topic of topics) {
          topicsRow.appendChild(createBadge(topic, 'cream'));
        }
        body.appendChild(topicsRow);
      }

      if (weekTasks.length > 0) {
        const tasksContainer = document.createElement('div');
        tasksContainer.className = 'daily-task-list';
        for (const task of weekTasks) {
          const row = document.createElement('div');
          row.className = 'roadmap-week__task-row';

          const info = document.createElement('div');
          const taskTitle = document.createElement('div');
          taskTitle.className = 'daily-task-row__title';
          taskTitle.textContent = task.title;
          const taskMeta = document.createElement('div');
          taskMeta.className = 'daily-task-row__meta';
          taskMeta.textContent = `Due ${formatDate(task.deadline)} · ${task.priority} Priority`;
          info.append(taskTitle, taskMeta);

          const controls = document.createElement('div');
          controls.className = 'btn-group';
          controls.appendChild(
            createBadge(
              task.status,
              WEEK_STATUS_BADGE_VARIANT[task.status] || 'neutral'
            )
          );

          const quickStatus = document.createElement('select');
          quickStatus.className = 'select task-status-select';
          quickStatus.setAttribute('aria-label', `Update status for ${task.title}`);
          for (const statusOpt of TASK_STATUSES) {
            const opt = document.createElement('option');
            opt.value = statusOpt;
            opt.textContent = statusOpt;
            quickStatus.appendChild(opt);
          }
          quickStatus.value = task.status;
          quickStatus.addEventListener('change', (e) => {
            handleTaskStatusChange(task, e.target.value);
          });
          controls.appendChild(quickStatus);

          row.append(info, controls);
          tasksContainer.appendChild(row);
        }
        body.appendChild(tasksContainer);
      } else {
        const emptyTasksNote = document.createElement('p');
        emptyTasksNote.className = 'table-cell-sub';
        emptyTasksNote.textContent = 'No tasks planned for this week yet.';
        body.appendChild(emptyTasksNote);
      }

      const actionsRow = document.createElement('div');
      actionsRow.className = 'btn-group';

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'btn btn--outline btn--sm';
      focusBtn.textContent = 'Open in Workbench';
      focusBtn.addEventListener('click', () => {
        appStore.setState({ selectedWeek: weekNum });
        renderPlanner();
      });

      const addTaskWeekBtn = document.createElement('button');
      addTaskWeekBtn.type = 'button';
      addTaskWeekBtn.className = 'btn btn--secondary btn--sm';
      addTaskWeekBtn.textContent = '+ Add Task to Week';
      addTaskWeekBtn.addEventListener('click', () =>
        openTaskModal(null, weekNum)
      );

      actionsRow.append(focusBtn, addTaskWeekBtn);
      body.appendChild(actionsRow);
      details.appendChild(body);
      allWeeksListEl.appendChild(details);
    }
  }

  function renderUpcomingTasks(planTasks) {
    if (!upcomingListEl || !upcomingEmptyEl) return;
    const upcoming = getUpcomingTasks(planTasks);
    upcomingListEl.innerHTML = '';

    if (upcoming.length === 0) {
      upcomingEmptyEl.hidden = false;
      return;
    }

    upcomingEmptyEl.hidden = true;

    for (const task of upcoming.slice(0, 8)) {
      const row = document.createElement('div');
      row.className = 'upcoming-item';

      const top = document.createElement('div');
      top.className = 'upcoming-item__top';

      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'skill-card__title-btn';
      titleBtn.textContent = task.title;
      titleBtn.addEventListener('click', () => {
        appStore.setState({ selectedWeek: task.week_number });
        renderPlanner();
      });

      const badge = createBadge(
        task.priority,
        PRIORITY_BADGE_VARIANT[task.priority] || 'neutral'
      );

      top.append(titleBtn, badge);

      const meta = document.createElement('div');
      meta.className = 'task-card__meta';
      meta.textContent = `Week ${task.week_number} · Due ${formatDate(task.deadline)} · ${task.status}`;

      row.append(top, meta);
      upcomingListEl.appendChild(row);
    }
  }

  function renderPlanner() {
    const {
      skills,
      activePlan,
      planWeeks,
      planTasks,
      selectedWeek,
      plannerLoading,
    } = appStore.getState();

    syncSkillOptions();

    if (loadingEl) loadingEl.hidden = !plannerLoading;
    if (plannerLoading) {
      if (noSkillsEl) noSkillsEl.hidden = true;
      if (createCardEl) createCardEl.hidden = true;
      if (workspaceEl) workspaceEl.hidden = true;
      if (addTaskTopBtn) addTaskTopBtn.hidden = true;
      return;
    }

    if (skills.length === 0) {
      if (noSkillsEl) noSkillsEl.hidden = false;
      if (createCardEl) createCardEl.hidden = true;
      if (workspaceEl) workspaceEl.hidden = true;
      if (addTaskTopBtn) addTaskTopBtn.hidden = true;
      return;
    }

    if (noSkillsEl) noSkillsEl.hidden = true;

    const selectedSkill = getSelectedSkill();
    if (!activePlan) {
      if (createCardEl) createCardEl.hidden = false;
      if (workspaceEl) workspaceEl.hidden = true;
      if (addTaskTopBtn) addTaskTopBtn.hidden = true;

      if (planTitleInput && selectedSkill) {
        planTitleInput.value = `${selectedSkill.name} — 12-Week Learning Plan`;
      }
      const defaultStart = selectedSkill?.start_date || getTodayIsoDate();
      if (planStartInput) {
        planStartInput.value = defaultStart;
      }
      if (planTargetInput) {
        planTargetInput.value = computePlanTargetDate(defaultStart);
      }
      if (planObjectiveInput) {
        planObjectiveInput.value = selectedSkill?.objective || '';
      }
      return;
    }

    if (createCardEl) createCardEl.hidden = true;
    if (workspaceEl) workspaceEl.hidden = false;
    if (addTaskTopBtn) addTaskTopBtn.hidden = false;

    const overallStats = calculatePlanStats(planTasks);
    const weekSummary = getWeekDetailsSummary(planTasks, selectedWeek);
    const activeWeekRecord = getActiveWeekRecord();
    const targetDate =
      activePlan.target_date || computePlanTargetDate(activePlan.start_date);
    const activeWeekNum = computeCurrentActiveWeek(activePlan.start_date);
    const remainingWeeks = countRemainingWeeks(planTasks);
    const { weekDeadline } = computeWeekDateRange(
      activePlan.start_date,
      selectedWeek
    );

    setText(qs('#planner-plan-title'), activePlan.title);
    setText(
      qs('#planner-plan-meta'),
      `${selectedSkill?.name || 'Skill'} · 12-Week Structured Roadmap`
    );
    setText(
      qs('#planner-overall-counts'),
      `${overallStats.completed} / ${overallStats.total} Tasks Completed`
    );

    // Plan Overview metrics
    setText(qs('#planner-overview-skill'), selectedSkill?.name || 'Skill');
    setText(qs('#planner-overview-duration'), '12 Weeks (84 days)');
    setText(
      qs('#planner-overview-dates'),
      `${formatDate(activePlan.start_date)} – ${formatDate(targetDate)}`
    );
    setText(qs('#planner-overview-active-week'), `Week ${activeWeekNum} of 12`);
    setText(qs('#planner-overview-total'), String(overallStats.total));
    setText(qs('#planner-overview-completed'), String(overallStats.completed));
    setText(
      qs('#planner-overview-pending'),
      String(overallStats.total - overallStats.completed)
    );
    setText(
      qs('#planner-overview-remaining-weeks'),
      `${remainingWeeks} of 12`
    );

    const objDisplay = qs('#planner-plan-objective-display');
    if (objDisplay) {
      const planObj = (activePlan.objective || '').trim();
      objDisplay.hidden = !planObj;
      objDisplay.textContent = planObj ? `Overall Objective: ${planObj}` : '';
    }

    setText(
      qs('#planner-overall-progress-label'),
      `${overallStats.percentage}%`
    );
    const overallFill = qs('#planner-overall-progress-fill');
    if (overallFill) overallFill.style.width = `${overallStats.percentage}%`;

    // Selected Week Workbench
    setText(qs('#planner-week-heading'), `Week ${selectedWeek} of 12`);
    const weekStatusBadge = qs('#planner-week-status-badge');
    if (weekStatusBadge) {
      weekStatusBadge.textContent = weekSummary.status;
      weekStatusBadge.className = `badge badge--${WEEK_STATUS_BADGE_VARIANT[weekSummary.status] || 'neutral'}`;
    }
    setText(
      qs('#planner-week-deadline'),
      `Weekly deadline: ${formatDate(weekDeadline)}`
    );
    setText(
      qs('#planner-week-progress-meta'),
      `Week ${selectedWeek} Task Completion (${weekSummary.completed} completed, ${weekSummary.pending} pending)`
    );
    setText(qs('#planner-week-progress-label'), `${weekSummary.percentage}%`);
    const weekFill = qs('#planner-week-progress-fill');
    if (weekFill) weekFill.style.width = `${weekSummary.percentage}%`;

    if (prevWeekBtn) prevWeekBtn.disabled = selectedWeek <= 1;
    if (nextWeekBtn) nextWeekBtn.disabled = selectedWeek >= 12;

    if (weekTitleInput) {
      weekTitleInput.value = activeWeekRecord?.title || '';
    }
    if (objectiveInput) {
      objectiveInput.value = activeWeekRecord?.objective || '';
    }
    setText(objectiveStatusEl, '');

    setText(
      qs('#planner-status-not-started'),
      String(overallStats.notStarted)
    );
    setText(
      qs('#planner-status-in-progress'),
      String(overallStats.inProgress)
    );
    setText(qs('#planner-status-completed'), String(overallStats.completed));

    renderTimeline(planWeeks, planTasks, selectedWeek);
    renderTopics(activeWeekRecord);
    renderWeekTasks(planTasks, selectedWeek);
    renderUpcomingTasks(planTasks);
    renderAllWeeksRoadmap(activePlan, planWeeks, planTasks, selectedWeek);
  }

  async function loadPlannerForSkill(skillId) {
    const { session, skills } = appStore.getState();
    const userId = session?.user?.id;
    hideAlert(plannerAlert);
    if (editPlanForm) editPlanForm.hidden = true;

    const targetSkillId =
      skillId && skills.some((s) => s.id === skillId)
        ? skillId
        : skills[0]?.id || null;

    appStore.setState({ plannerSkillId: targetSkillId, selectedWeek: 1 });

    if (!userId || !targetSkillId) {
      appStore.setState({
        activePlan: null,
        planWeeks: [],
        planTasks: [],
        plannerLoading: false,
      });
      renderPlanner();
      return;
    }

    appStore.setState({ plannerLoading: true });
    renderPlanner();

    const { plan, weeks, tasks, error } = await getPlanBySkill(
      userId,
      targetSkillId
    );

    appStore.setState({
      activePlan: plan,
      planWeeks: weeks,
      planTasks: tasks,
      plannerLoading: false,
    });

    if (error) {
      showAlert(
        plannerAlert,
        formatPlannerErrorMessage(error, 'load 12-week plan'),
        'error'
      );
    }

    renderPlanner();
  }

  async function openPlannerForSkill(skillId, weekNumber = 1) {
    if (typeof onNavigate === 'function') {
      onNavigate('/planner');
    } else {
      window.location.hash = '#/planner';
    }
    await loadPlannerForSkill(skillId);
    if (weekNumber >= 1 && weekNumber <= 12) {
      appStore.setState({ selectedWeek: weekNumber });
      renderPlanner();
    }
  }

  // Event Listeners
  skillSelect?.addEventListener('change', (e) => {
    loadPlannerForSkill(e.target.value);
  });

  planStartInput?.addEventListener('change', () => {
    if (planStartInput.value && planTargetInput) {
      planTargetInput.value = computePlanTargetDate(planStartInput.value);
    }
  });

  editPlanBtn?.addEventListener('click', () => {
    const { activePlan } = appStore.getState();
    if (!editPlanForm || !activePlan) return;
    const isHidden = editPlanForm.hidden;
    if (isHidden) {
      if (editPlanTitleInput) editPlanTitleInput.value = activePlan.title || '';
      if (editPlanStartInput) editPlanStartInput.value = activePlan.start_date || '';
      if (editPlanTargetInput) {
        editPlanTargetInput.value =
          activePlan.target_date || computePlanTargetDate(activePlan.start_date);
      }
      if (editPlanObjectiveInput) {
        editPlanObjectiveInput.value = activePlan.objective || '';
      }
    }
    editPlanForm.hidden = !isHidden;
  });

  editPlanCancelBtn?.addEventListener('click', () => {
    if (editPlanForm) editPlanForm.hidden = true;
  });

  editPlanForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert(plannerAlert);

    const { session, activePlan, allPlans } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId || !activePlan) return;

    const payload = {
      title: editPlanTitleInput?.value || '',
      startDate: editPlanStartInput?.value || '',
      targetDate: editPlanTargetInput?.value || '',
      objective: editPlanObjectiveInput?.value || '',
    };

    const validation = validateLearningPlanForm(payload);
    if (!validation.isValid) {
      showAlert(plannerAlert, Object.values(validation.errors)[0], 'error');
      return;
    }

    setButtonLoading(editPlanSaveBtn, true, 'Saving...', 'Save Plan Details');
    const { plan: updatedPlan, error } = await updateLearningPlan(
      activePlan.id,
      userId,
      payload
    );
    setButtonLoading(editPlanSaveBtn, false, 'Saving...', 'Save Plan Details');

    if (error || !updatedPlan) {
      showAlert(
        plannerAlert,
        formatPlannerErrorMessage(error, 'update plan details'),
        'error'
      );
      return;
    }

    appStore.setState({
      activePlan: updatedPlan,
      allPlans: allPlans.map((p) => (p.id === updatedPlan.id ? updatedPlan : p)),
    });
    editPlanForm.hidden = true;
    renderPlanner();
    onWorkspaceDataChanged?.();
    showAlert(plannerAlert, 'Learning plan overview updated.', 'success');
  });

  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert(plannerAlert);

    const { session, plannerSkillId } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId || !plannerSkillId) return;

    const payload = {
      title: planTitleInput?.value || '',
      startDate: planStartInput?.value || '',
      targetDate: planTargetInput?.value || '',
      objective: planObjectiveInput?.value || '',
    };

    const validation = validateLearningPlanForm(payload);
    if (!validation.isValid) {
      showAlert(plannerAlert, Object.values(validation.errors)[0], 'error');
      return;
    }

    setButtonLoading(createPlanBtn, true, 'Creating...', 'Create 12-Week Plan');
    const { plan, weeks, error } = await createLearningPlan(
      userId,
      plannerSkillId,
      payload
    );
    setButtonLoading(createPlanBtn, false, 'Creating...', 'Create 12-Week Plan');

    if (error) {
      showAlert(
        plannerAlert,
        formatPlannerErrorMessage(error, 'create 12-week plan'),
        'error'
      );
      return;
    }

    const nextAllPlans = applyRealtimeRecordChange(
      appStore.getState().allPlans,
      'INSERT',
      plan,
      null,
      { prependOnInsert: true }
    );
    appStore.setState({
      activePlan: plan,
      allPlans: nextAllPlans,
      planWeeks: weeks,
      planTasks: [],
      selectedWeek: 1,
    });
    renderPlanner();
    onWorkspaceDataChanged?.();
    showAlert(plannerAlert, '12-week learning plan created.', 'success');
  });

  prevWeekBtn?.addEventListener('click', () => {
    const { selectedWeek } = appStore.getState();
    if (selectedWeek > 1) {
      appStore.setState({ selectedWeek: selectedWeek - 1 });
      renderPlanner();
    }
  });

  nextWeekBtn?.addEventListener('click', () => {
    const { selectedWeek } = appStore.getState();
    if (selectedWeek < 12) {
      appStore.setState({ selectedWeek: selectedWeek + 1 });
      renderPlanner();
    }
  });

  objectiveForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session, planWeeks } = appStore.getState();
    const userId = session?.user?.id;
    const activeWeek = getActiveWeekRecord();
    if (!userId || !activeWeek) return;

    setButtonLoading(saveObjectiveBtn, true, 'Saving...', 'Save Weekly Goal');
    const { week: updated, error } = await saveWeekDetails(
      activeWeek.id,
      userId,
      {
        title: weekTitleInput?.value || '',
        objective: objectiveInput?.value || '',
      }
    );
    setButtonLoading(saveObjectiveBtn, false, 'Saving...', 'Save Weekly Goal');

    if (error) {
      showAlert(
        plannerAlert,
        formatPlannerErrorMessage(error, 'save weekly goal'),
        'error'
      );
      return;
    }

    const nextWeeks = planWeeks.map((w) => (w.id === updated.id ? updated : w));
    appStore.setState({ planWeeks: nextWeeks });
    renderPlanner();
    setText(objectiveStatusEl, 'Weekly goal saved');
  });

  topicForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const topicText = (topicInput?.value || '').trim();
    if (!topicText) return;

    const { session, planWeeks } = appStore.getState();
    const userId = session?.user?.id;
    const activeWeek = getActiveWeekRecord();
    if (!userId || !activeWeek) return;

    const existingTopics = Array.isArray(activeWeek.topics)
      ? activeWeek.topics
      : [];
    const nextTopics = [...existingTopics, topicText];

    const { week: updated, error } = await saveWeekDetails(
      activeWeek.id,
      userId,
      { topics: nextTopics }
    );

    if (error) {
      showAlert(
        plannerAlert,
        formatPlannerErrorMessage(error, 'add topic'),
        'error'
      );
      return;
    }

    topicForm.reset();
    const nextWeeks = planWeeks.map((w) => (w.id === updated.id ? updated : w));
    appStore.setState({ planWeeks: nextWeeks });
    renderPlanner();
  });

  // Task modal triggers
  qs('#planner-add-task-btn')?.addEventListener('click', () => openTaskModal(null));
  qs('#planner-empty-add-task-btn')?.addEventListener('click', () =>
    openTaskModal(null)
  );
  addTaskTopBtn?.addEventListener('click', () => openTaskModal(null));

  qs('#task-modal-close')?.addEventListener('click', closeTaskModal);
  qs('#task-modal-cancel')?.addEventListener('click', closeTaskModal);
  taskModalBackdrop?.addEventListener('click', (e) => {
    if (e.target === taskModalBackdrop) closeTaskModal();
  });

  qs('#delete-task-modal-cancel')?.addEventListener('click', closeDeleteTaskModal);
  deleteTaskBackdrop?.addEventListener('click', (e) => {
    if (e.target === deleteTaskBackdrop) closeDeleteTaskModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeTaskModal();
      closeDeleteTaskModal();
    }
  });

  taskForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert(taskModalAlert);
    clearTaskErrors();

    const { session, activePlan, planTasks } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId || !activePlan) {
      showAlert(taskModalAlert, 'Create or select a 12-week plan first.', 'error');
      return;
    }

    const payload = {
      title: taskTitleInput?.value || '',
      description: taskDescInput?.value || '',
      skillId: taskSkillSelect?.value || '',
      weekNumber: Number(taskWeekSelect?.value || 1),
      plannedDate: taskPlannedInput?.value || '',
      deadline: taskDeadlineInput?.value || '',
      priority: taskPrioritySelect?.value || 'Medium',
      status: taskStatusSelect?.value || 'Not Started',
    };

    const validation = validateTaskForm(payload);
    if (!validation.isValid) {
      setFieldError(taskTitleInput, taskTitleErr, validation.errors.title);
      setFieldError(taskSkillSelect, taskSkillErr, validation.errors.skillId);
      setFieldError(taskWeekSelect, taskWeekErr, validation.errors.weekNumber);
      setFieldError(
        taskPlannedInput,
        taskPlannedErr,
        validation.errors.plannedDate
      );
      setFieldError(
        taskDeadlineInput,
        taskDeadlineErr,
        validation.errors.deadline
      );
      return;
    }

    const editingId = taskIdInput?.value || '';
    const idleLabel = editingId ? 'Save Changes' : 'Save Task';
    setButtonLoading(taskSubmitBtn, true, 'Saving...', idleLabel);

    const result = editingId
      ? await updateTask(editingId, userId, payload)
      : await createTask(userId, activePlan.id, payload);

    setButtonLoading(taskSubmitBtn, false, 'Saving...', idleLabel);

    if (result.error) {
      showAlert(
        taskModalAlert,
        formatPlannerErrorMessage(result.error, 'save task'),
        'error'
      );
      return;
    }

    const nextTasks = editingId
      ? planTasks.map((t) => (t.id === editingId ? result.task : t))
      : [...planTasks, result.task];

    const nextAllTasks = applyRealtimeRecordChange(
      appStore.getState().allTasks,
      editingId ? 'UPDATE' : 'INSERT',
      result.task
    );

    appStore.setState({
      planTasks: nextTasks,
      allTasks: nextAllTasks,
      selectedWeek: result.task.week_number,
    });
    closeTaskModal();
    renderPlanner();
    onWorkspaceDataChanged?.();

    const syncRes = await syncSkillProgressFromTasks(
      userId,
      result.task.skill_id
    );
    if (syncRes.skill && typeof onSkillProgressSynced === 'function') {
      onSkillProgressSynced(syncRes.skill);
    }
  });

  deleteTaskConfirmBtn?.addEventListener('click', async () => {
    if (!pendingDeleteTask) return;
    hideAlert(deleteTaskAlert);

    const { session, planTasks } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId) return;

    const targetId = pendingDeleteTask.id;
    const targetSkillId = pendingDeleteTask.skill_id;
    setButtonLoading(deleteTaskConfirmBtn, true, 'Deleting...', 'Delete Task');
    const { error } = await deleteTask(targetId, userId);
    setButtonLoading(deleteTaskConfirmBtn, false, 'Deleting...', 'Delete Task');

    if (error) {
      showAlert(
        deleteTaskAlert,
        formatPlannerErrorMessage(error, 'delete task'),
        'error'
      );
      return;
    }

    const nextTasks = planTasks.filter((t) => t.id !== targetId);
    const nextAllTasks = appStore
      .getState()
      .allTasks.filter((t) => t.id !== targetId);
    appStore.setState({ planTasks: nextTasks, allTasks: nextAllTasks });
    closeDeleteTaskModal();
    renderPlanner();
    onWorkspaceDataChanged?.();

    const syncRes = await syncSkillProgressFromTasks(userId, targetSkillId);
    if (syncRes.skill && typeof onSkillProgressSynced === 'function') {
      onSkillProgressSynced(syncRes.skill);
    }
  });

  return {
    loadPlannerForSkill,
    openPlannerForSkill,
    renderPlanner,
    clearPlanner: () => {
      appStore.setState({
        plannerSkillId: null,
        activePlan: null,
        planWeeks: [],
        planTasks: [],
        selectedWeek: 1,
        plannerLoading: false,
      });
      renderPlanner();
    },
  };
}
