import {
  clearFormErrors,
  hideAlert,
  qs,
  qsa,
  setButtonLoading,
  setFieldError,
  setText,
  showAlert,
} from './dom.js';
import { appStore } from './state.js';
import {
  createSkill,
  deleteSkill,
  filterSkills,
  formatSkillErrorMessage,
  listSkills,
  updateSkill,
} from '../services/skillService.js';
import { validateSkillForm } from '../utils/validators.js';

const STATUS_META = {
  not_started: { label: 'Not Started', variant: 'neutral' },
  in_progress: { label: 'In Progress', variant: 'primary' },
  completed: { label: 'Completed', variant: 'gold' },
  paused: { label: 'Paused', variant: 'cream' },
};

function getStatusMeta(status) {
  return STATUS_META[status] || STATUS_META.in_progress;
}

function formatDate(dateString) {
  if (!dateString) return '—';
  const parsed = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateString;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function getDefaultTargetDate() {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return date.toISOString().slice(0, 10);
}

function createBadgeNode(text, variant) {
  const span = document.createElement('span');
  span.className = `badge badge--${variant}`;
  span.textContent = text;
  return span;
}

function createProgressBlock(percentage, isHighlight = false) {
  const wrapper = document.createElement('div');
  wrapper.className = 'progress';

  const header = document.createElement('div');
  header.className = 'progress__header';

  const label = document.createElement('span');
  label.className = 'progress__label';
  label.textContent = 'Progress';

  const value = document.createElement('span');
  value.className = 'progress__value';
  value.textContent = `${percentage}%`;

  header.append(label, value);

  const track = document.createElement('div');
  track.className = 'progress__track';
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuenow', String(percentage));
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');

  const fill = document.createElement('div');
  fill.className = isHighlight
    ? 'progress__fill progress__fill--gold'
    : 'progress__fill';
  fill.style.width = `${percentage}%`;

  track.appendChild(fill);
  wrapper.append(header, track);
  return wrapper;
}

/**
 * Wires Skill CRUD, Search & Filter, Skill Cards, Detail Page, and Dashboard Summary.
 */
export function initSkillsController({ onNavigate, onOpenPlanner, onSkillsChanged } = {}) {
  const skillsGrid = qs('#skills-grid');
  const skillsLoadingEl = qs('#skills-loading-state');
  const skillsErrorEl = qs('#skills-error-state');
  const skillsErrorTextEl = qs('#skills-error-text');
  const skillsRetryBtn = qs('#skills-retry-btn');
  const skillsEmptyEl = qs('#skills-empty-state');
  const skillsEmptyTitleEl = qs('#skills-empty-title');
  const skillsEmptyTextEl = qs('#skills-empty-text');
  const skillsEmptyAddBtn = qs('#skills-empty-add-btn');
  const clearFiltersBtn = qs('#skills-clear-filters-btn');
  const skillsAlertEl = qs('#skills-alert');

  // Filter controls
  const searchInput = qs('#skills-search-input');
  const topbarSearchInput = qs('#topbar-search-input');
  const categoryFilter = qs('#skills-category-filter');
  const statusFilter = qs('#skills-status-filter');
  const levelFilter = qs('#skills-level-filter');

  // Add/Edit Modal elements
  const modalBackdrop = qs('#skill-modal-backdrop');
  const modalTitle = qs('#skill-modal-title');
  const modalSubtitle = qs('#skill-modal-subtitle');
  const modalAlert = qs('#skill-modal-alert');
  const modalForm = qs('#skill-form');
  const examplesGroup = qs('#skill-examples-group');
  const skillIdInput = qs('#skill-id-input');
  const nameInput = qs('#skill-name-input');
  const categorySelect = qs('#skill-category-select');
  const currentLevelSelect = qs('#skill-current-level-select');
  const targetLevelSelect = qs('#skill-target-level-select');
  const startDateInput = qs('#skill-start-date-input');
  const targetDateInput = qs('#skill-target-date-input');
  const statusSelect = qs('#skill-status-select');
  const progressInput = qs('#skill-progress-input');
  const objectiveInput = qs('#skill-objective-input');
  const modalSubmitBtn = qs('#skill-modal-submit');

  const nameErr = qs('#skill-name-error');
  const categoryErr = qs('#skill-category-error');
  const currentLevelErr = qs('#skill-current-level-error');
  const targetLevelErr = qs('#skill-target-level-error');
  const startDateErr = qs('#skill-start-date-error');
  const targetDateErr = qs('#skill-target-date-error');
  const progressErr = qs('#skill-progress-error');
  const objectiveErr = qs('#skill-objective-error');

  // Delete Modal elements
  const deleteBackdrop = qs('#delete-skill-modal-backdrop');
  const deleteNameEl = qs('#delete-skill-name');
  const deleteAlert = qs('#delete-modal-alert');
  const deleteConfirmBtn = qs('#delete-modal-confirm');

  // Detail View elements
  const detailAlert = qs('#detail-alert');
  const detailProgressForm = qs('#detail-progress-form');
  const detailProgressInput = qs('#detail-progress-input');
  const detailStatusSelect = qs('#detail-status-select');
  const detailSaveProgressBtn = qs('#detail-save-progress-btn');

  let activeDetailSkillId = null;
  let pendingDeleteSkill = null;
  let skillsLoadError = false;
  let skillsErrorMessage = '';

  function getFilters() {
    return {
      query: searchInput?.value || '',
      category: categoryFilter?.value || 'all',
      status: statusFilter?.value || 'all',
      level: levelFilter?.value || 'all',
    };
  }

  function hasActiveFilters(filters) {
    return (
      Boolean(filters.query.trim()) ||
      filters.category !== 'all' ||
      filters.status !== 'all' ||
      filters.level !== 'all'
    );
  }

  function resetFilters() {
    if (searchInput) searchInput.value = '';
    if (topbarSearchInput) topbarSearchInput.value = '';
    if (categoryFilter) categoryFilter.value = 'all';
    if (statusFilter) statusFilter.value = 'all';
    if (levelFilter) levelFilter.value = 'all';
    renderSkillsList();
  }

  function clearSkillFormErrors() {
    clearFormErrors([
      { input: nameInput, error: nameErr },
      { input: categorySelect, error: categoryErr },
      { input: currentLevelSelect, error: currentLevelErr },
      { input: targetLevelSelect, error: targetLevelErr },
      { input: startDateInput, error: startDateErr },
      { input: targetDateInput, error: targetDateErr },
      { input: progressInput, error: progressErr },
      { input: objectiveInput, error: objectiveErr },
    ]);
  }

  function openSkillModal(skill = null) {
    if (!modalBackdrop || !modalForm) return;
    hideAlert(modalAlert);
    clearSkillFormErrors();

    const isEditing = Boolean(skill);
    if (examplesGroup) examplesGroup.hidden = isEditing;

    if (isEditing) {
      setText(modalTitle, `Edit ${skill.name}`);
      setText(
        modalSubtitle,
        'Update proficiency levels, timeline, progress, or learning objective.'
      );
      setText(modalSubmitBtn, 'Save Changes');

      skillIdInput.value = skill.id;
      nameInput.value = skill.name;
      categorySelect.value = skill.category;
      currentLevelSelect.value = skill.current_level;
      targetLevelSelect.value = skill.target_level;
      startDateInput.value = skill.start_date;
      targetDateInput.value = skill.target_date;
      statusSelect.value = skill.status;
      progressInput.value = String(skill.progress_percentage ?? 0);
      objectiveInput.value = skill.objective || '';
    } else {
      setText(modalTitle, 'Add New Skill');
      setText(
        modalSubtitle,
        'Define your current proficiency, target level, and timeline.'
      );
      setText(modalSubmitBtn, 'Save Skill');

      modalForm.reset();
      skillIdInput.value = '';
      categorySelect.value = 'Frontend';
      currentLevelSelect.value = 'Beginner';
      targetLevelSelect.value = 'Intermediate';
      startDateInput.value = getTodayIsoDate();
      targetDateInput.value = getDefaultTargetDate();
      statusSelect.value = 'in_progress';
      progressInput.value = '0';
    }

    modalBackdrop.hidden = false;
    nameInput?.focus();
  }

  function closeSkillModal() {
    if (modalBackdrop) modalBackdrop.hidden = true;
  }

  function openDeleteModal(skill) {
    if (!deleteBackdrop || !skill) return;
    pendingDeleteSkill = skill;
    hideAlert(deleteAlert);
    setText(deleteNameEl, skill.name);
    deleteBackdrop.hidden = false;
  }

  function closeDeleteModal() {
    pendingDeleteSkill = null;
    if (deleteBackdrop) deleteBackdrop.hidden = true;
  }

  function navigateToDetail(skillId) {
    if (typeof onNavigate === 'function') {
      onNavigate(`/skills/${skillId}`);
    } else {
      window.location.hash = `#/skills/${skillId}`;
    }
  }

  function buildSkillCard(skill) {
    const card = document.createElement('article');
    card.className = 'skill-card';

    const top = document.createElement('div');
    top.className = 'skill-card__top';

    const titleWrap = document.createElement('div');
    const titleBtn = document.createElement('button');
    titleBtn.type = 'button';
    titleBtn.className = 'skill-card__title-btn';
    titleBtn.textContent = skill.name;
    titleBtn.addEventListener('click', () => navigateToDetail(skill.id));

    const categoryLine = document.createElement('div');
    categoryLine.className = 'skill-card__category';
    categoryLine.textContent = skill.category;

    titleWrap.append(titleBtn, categoryLine);

    const statusMeta = getStatusMeta(skill.status);
    const statusBadge = createBadgeNode(statusMeta.label, statusMeta.variant);

    top.append(titleWrap, statusBadge);

    const metaGrid = document.createElement('div');
    metaGrid.className = 'skill-card__meta';

    const metaEntries = [
      ['Current Level', skill.current_level],
      ['Target Level', skill.target_level],
      ['Start Date', formatDate(skill.start_date)],
      ['Target Date', formatDate(skill.target_date)],
    ];

    for (const [labelText, valueText] of metaEntries) {
      const item = document.createElement('div');
      item.className = 'skill-meta-item';
      const lbl = document.createElement('span');
      lbl.className = 'skill-meta-item__label';
      lbl.textContent = labelText;
      const val = document.createElement('span');
      val.className = 'skill-meta-item__value';
      val.textContent = valueText;
      item.append(lbl, val);
      metaGrid.appendChild(item);
    }

    const progressBlock = createProgressBlock(
      skill.progress_percentage ?? 0,
      skill.status === 'completed'
    );

    const actions = document.createElement('div');
    actions.className = 'skill-card__actions';

    const leftBtns = document.createElement('div');
    leftBtns.className = 'btn-group';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn--secondary btn--sm';
    openBtn.textContent = 'View Details';
    openBtn.addEventListener('click', () => navigateToDetail(skill.id));

    const planBtn = document.createElement('button');
    planBtn.type = 'button';
    planBtn.className = 'btn btn--ghost btn--sm';
    planBtn.textContent = '12-Week Plan';
    planBtn.addEventListener('click', () => {
      if (typeof onOpenPlanner === 'function') {
        onOpenPlanner(skill.id);
      } else {
        navigateToDetail(skill.id);
      }
    });

    leftBtns.append(openBtn, planBtn);

    const rightBtns = document.createElement('div');
    rightBtns.className = 'btn-group';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn--outline btn--sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openSkillModal(skill));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn--danger-outline btn--sm';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => openDeleteModal(skill));

    rightBtns.append(editBtn, delBtn);
    actions.append(leftBtns, rightBtns);

    card.append(top, metaGrid, progressBlock, actions);
    return card;
  }

  function renderDashboardSummary() {
    if (typeof onSkillsChanged === 'function') {
      onSkillsChanged();
    }
  }

  function renderSkillsList() {
    const { skills, skillsLoading } = appStore.getState();

    if (skillsLoadingEl) skillsLoadingEl.hidden = !skillsLoading;
    if (skillsLoading) {
      if (skillsErrorEl) skillsErrorEl.hidden = true;
      if (skillsGrid) skillsGrid.hidden = true;
      if (skillsEmptyEl) skillsEmptyEl.hidden = true;
      return;
    }

    if (skillsLoadError) {
      if (skillsGrid) {
        skillsGrid.innerHTML = '';
        skillsGrid.hidden = true;
      }
      if (skillsEmptyEl) skillsEmptyEl.hidden = true;
      if (skillsErrorEl) {
        setText(
          skillsErrorTextEl,
          skillsErrorMessage ||
            'We could not retrieve your skills from the database right now.'
        );
        skillsErrorEl.hidden = false;
      }
      return;
    }

    if (skillsErrorEl) skillsErrorEl.hidden = true;

    const filters = getFilters();
    const filtered = filterSkills(skills, filters);

    if (!skillsGrid || !skillsEmptyEl) return;

    skillsGrid.innerHTML = '';

    if (filtered.length === 0) {
      skillsGrid.hidden = true;
      skillsEmptyEl.hidden = false;

      const filtering = hasActiveFilters(filters) && skills.length > 0;
      setText(
        skillsEmptyTitleEl,
        filtering ? 'No matching skills found' : 'No skills tracked yet'
      );
      setText(
        skillsEmptyTextEl,
        filtering
          ? 'Try adjusting your search query or clearing active category/status filters.'
          : 'Add your first skill—such as HTML & CSS, JavaScript, Python, React.js, SQL, or Communication Skills—to start tracking your growth.'
      );
      if (skillsEmptyAddBtn) skillsEmptyAddBtn.hidden = filtering;
      if (clearFiltersBtn) clearFiltersBtn.hidden = !filtering;
      return;
    }

    skillsEmptyEl.hidden = true;
    skillsGrid.hidden = false;

    for (const skill of filtered) {
      skillsGrid.appendChild(buildSkillCard(skill));
    }
  }

  function renderSkillDetail(skillId) {
    activeDetailSkillId = skillId;
    hideAlert(detailAlert);

    const { skills } = appStore.getState();
    const skill = skills.find((item) => item.id === skillId);

    if (!skill) {
      setText(qs('#detail-skill-name'), 'Skill not found');
      setText(
        qs('#detail-skill-objective'),
        'This skill may have been deleted or does not exist in your workspace.'
      );
      return;
    }

    const statusMeta = getStatusMeta(skill.status);
    const progress = Number(skill.progress_percentage ?? 0);

    setText(qs('#detail-skill-name'), skill.name);
    const catEl = qs('#detail-skill-category');
    if (catEl) {
      catEl.textContent = skill.category;
      catEl.className = 'badge badge--cream';
    }
    const statusEl = qs('#detail-skill-status');
    if (statusEl) {
      statusEl.textContent = statusMeta.label;
      statusEl.className = `badge badge--${statusMeta.variant}`;
    }

    setText(
      qs('#detail-skill-objective'),
      skill.objective || 'No learning objective specified yet.'
    );
    setText(qs('#detail-current-level'), skill.current_level);
    setText(qs('#detail-target-level'), skill.target_level);
    setText(qs('#detail-start-date'), formatDate(skill.start_date));
    setText(qs('#detail-target-date'), formatDate(skill.target_date));

    setText(qs('#detail-progress-badge'), `${progress}%`);
    setText(qs('#detail-progress-label'), `${progress}%`);
    const fillEl = qs('#detail-progress-fill');
    if (fillEl) {
      fillEl.className =
        skill.status === 'completed'
          ? 'progress__fill progress__fill--gold'
          : 'progress__fill';
      fillEl.style.width = `${progress}%`;
    }

    if (detailProgressInput) detailProgressInput.value = String(progress);
    if (detailStatusSelect) detailStatusSelect.value = skill.status;
  }

  async function loadUserSkills(userId) {
    if (!userId) {
      skillsLoadError = false;
      skillsErrorMessage = '';
      appStore.setState({ skills: [], skillsLoading: false });
      return [];
    }

    skillsLoadError = false;
    skillsErrorMessage = '';
    hideAlert(skillsAlertEl);
    appStore.setState({ skillsLoading: true });
    renderSkillsList();

    const { skills, error } = await listSkills(userId);
    skillsLoadError = Boolean(error);
    skillsErrorMessage = error
      ? formatSkillErrorMessage(error, 'load your skills')
      : '';
    appStore.setState({ skills, skillsLoading: false });

    renderDashboardSummary(skills);
    renderSkillsList();
    if (activeDetailSkillId) {
      renderSkillDetail(activeDetailSkillId);
    }
    return skills;
  }

  // Example starter chip click handler
  for (const chip of qsa('[data-example-skill]')) {
    chip.addEventListener('click', () => {
      if (nameInput) nameInput.value = chip.dataset.exampleSkill || '';
      if (categorySelect && chip.dataset.exampleCategory) {
        categorySelect.value = chip.dataset.exampleCategory;
      }
      nameInput?.focus();
    });
  }

  // Open modal & retry triggers
  qs('#skills-add-btn')?.addEventListener('click', () => openSkillModal(null));
  qs('#skills-empty-add-btn')?.addEventListener('click', () =>
    openSkillModal(null)
  );
  qs('#dashboard-add-skill-btn')?.addEventListener('click', () =>
    openSkillModal(null)
  );
  skillsRetryBtn?.addEventListener('click', () => {
    const userId = appStore.getState().session?.user?.id;
    if (userId) loadUserSkills(userId);
  });

  // Modal close triggers
  qs('#skill-modal-close')?.addEventListener('click', closeSkillModal);
  qs('#skill-modal-cancel')?.addEventListener('click', closeSkillModal);
  modalBackdrop?.addEventListener('click', (event) => {
    if (event.target === modalBackdrop) closeSkillModal();
  });

  qs('#delete-modal-cancel')?.addEventListener('click', closeDeleteModal);
  deleteBackdrop?.addEventListener('click', (event) => {
    if (event.target === deleteBackdrop) closeDeleteModal();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeSkillModal();
      closeDeleteModal();
    }
  });

  // Search & Filter listeners
  searchInput?.addEventListener('input', renderSkillsList);
  categoryFilter?.addEventListener('change', renderSkillsList);
  statusFilter?.addEventListener('change', renderSkillsList);
  levelFilter?.addEventListener('change', renderSkillsList);
  clearFiltersBtn?.addEventListener('click', resetFilters);

  topbarSearchInput?.addEventListener('input', () => {
    if (searchInput) searchInput.value = topbarSearchInput.value;
    if (appStore.getState().currentRoute !== '/skills') {
      if (typeof onNavigate === 'function') {
        onNavigate('/skills');
      } else {
        window.location.hash = '#/skills';
      }
    }
    renderSkillsList();
  });

  // Add / Edit Skill Submit
  modalForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(modalAlert);
    clearSkillFormErrors();

    const { session } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId) {
      showAlert(modalAlert, 'You must be signed in to save a skill.', 'error');
      return;
    }

    const payload = {
      name: nameInput?.value || '',
      category: categorySelect?.value || '',
      currentLevel: currentLevelSelect?.value || '',
      targetLevel: targetLevelSelect?.value || '',
      startDate: startDateInput?.value || '',
      targetDate: targetDateInput?.value || '',
      status: statusSelect?.value || 'in_progress',
      progressPercentage: progressInput?.value ?? 0,
      objective: objectiveInput?.value || '',
    };

    const validation = validateSkillForm(payload);
    if (!validation.isValid) {
      setFieldError(nameInput, nameErr, validation.errors.name);
      setFieldError(categorySelect, categoryErr, validation.errors.category);
      setFieldError(
        currentLevelSelect,
        currentLevelErr,
        validation.errors.currentLevel
      );
      setFieldError(
        targetLevelSelect,
        targetLevelErr,
        validation.errors.targetLevel
      );
      setFieldError(startDateInput, startDateErr, validation.errors.startDate);
      setFieldError(
        targetDateInput,
        targetDateErr,
        validation.errors.targetDate
      );
      setFieldError(
        progressInput,
        progressErr,
        validation.errors.progressPercentage
      );
      setFieldError(objectiveInput, objectiveErr, validation.errors.objective);
      return;
    }

    const editingId = skillIdInput?.value || '';
    const idleLabel = editingId ? 'Save Changes' : 'Save Skill';
    setButtonLoading(modalSubmitBtn, true, 'Saving...', idleLabel);

    const result = editingId
      ? await updateSkill(editingId, userId, payload)
      : await createSkill(userId, payload);

    setButtonLoading(modalSubmitBtn, false, 'Saving...', idleLabel);

    if (result.error || !result.skill) {
      showAlert(
        modalAlert,
        formatSkillErrorMessage(
          result.error,
          editingId ? 'update this skill' : 'save this skill'
        ),
        'error'
      );
      return;
    }

    skillsLoadError = false;
    skillsErrorMessage = '';
    const currentSkills = appStore.getState().skills;
    const nextSkills = editingId
      ? currentSkills.map((item) =>
          item.id === editingId ? result.skill : item
        )
      : [result.skill, ...currentSkills];

    appStore.setState({ skills: nextSkills });
    renderDashboardSummary(nextSkills);
    renderSkillsList();
    if (activeDetailSkillId === result.skill.id) {
      renderSkillDetail(result.skill.id);
      showAlert(
        detailAlert,
        `Changes to "${result.skill.name}" were saved.`,
        'success'
      );
    }

    closeSkillModal();
    showAlert(
      skillsAlertEl,
      editingId
        ? `Changes to "${result.skill.name}" were saved.`
        : `"${result.skill.name}" was added to your skills.`,
      'success'
    );
  });

  // Confirm Delete Skill
  deleteConfirmBtn?.addEventListener('click', async () => {
    if (!pendingDeleteSkill) return;
    hideAlert(deleteAlert);

    const { session } = appStore.getState();
    const userId = session?.user?.id;
    if (!userId) return;

    const targetId = pendingDeleteSkill.id;
    const targetName = pendingDeleteSkill.name;
    setButtonLoading(deleteConfirmBtn, true, 'Deleting...', 'Delete Skill');
    const { error } = await deleteSkill(targetId, userId);
    setButtonLoading(deleteConfirmBtn, false, 'Deleting...', 'Delete Skill');

    if (error) {
      showAlert(
        deleteAlert,
        formatSkillErrorMessage(error, 'delete this skill'),
        'error'
      );
      return;
    }

    const state = appStore.getState();
    const nextSkills = state.skills.filter((item) => item.id !== targetId);
    const nextPlans = state.allPlans.filter((p) => p.skill_id !== targetId);
    const nextAllTasks = state.allTasks.filter((t) => t.skill_id !== targetId);
    const nextLogs = state.dailyLogs.filter((l) => l.skill_id !== targetId);
    const deletingActivePlan = state.activePlan?.skill_id === targetId;
    appStore.setState({
      skills: nextSkills,
      allPlans: nextPlans,
      allTasks: nextAllTasks,
      dailyLogs: nextLogs,
      plannerSkillId:
        state.plannerSkillId === targetId ? null : state.plannerSkillId,
      activePlan: deletingActivePlan ? null : state.activePlan,
      planWeeks: deletingActivePlan ? [] : state.planWeeks,
      planTasks: deletingActivePlan ? [] : state.planTasks,
    });
    renderDashboardSummary(nextSkills);
    renderSkillsList();

    const wasViewingDeleted = activeDetailSkillId === targetId;
    closeDeleteModal();

    if (wasViewingDeleted) {
      activeDetailSkillId = null;
      if (typeof onNavigate === 'function') {
        onNavigate('/skills');
      } else {
        window.location.hash = '#/skills';
      }
    }

    showAlert(skillsAlertEl, `"${targetName}" was deleted.`, 'success');
  });

  // Detail View Edit / Delete / Quick Progress
  qs('#detail-edit-btn')?.addEventListener('click', () => {
    const skill = appStore
      .getState()
      .skills.find((item) => item.id === activeDetailSkillId);
    if (skill) openSkillModal(skill);
  });

  qs('#detail-delete-btn')?.addEventListener('click', () => {
    const skill = appStore
      .getState()
      .skills.find((item) => item.id === activeDetailSkillId);
    if (skill) openDeleteModal(skill);
  });

  qs('#detail-open-planner-btn')?.addEventListener('click', () => {
    if (activeDetailSkillId && typeof onOpenPlanner === 'function') {
      onOpenPlanner(activeDetailSkillId);
    }
  });

  detailProgressForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(detailAlert);

    const { session, skills } = appStore.getState();
    const userId = session?.user?.id;
    const skill = skills.find((item) => item.id === activeDetailSkillId);
    if (!userId || !skill) return;

    const nextProgress = Number(detailProgressInput?.value ?? 0);
    const nextStatus = detailStatusSelect?.value || skill.status;

    const payload = {
      name: skill.name,
      category: skill.category,
      currentLevel: skill.current_level,
      targetLevel: skill.target_level,
      startDate: skill.start_date,
      targetDate: skill.target_date,
      objective: skill.objective,
      status: nextStatus,
      progressPercentage: nextProgress,
    };

    const validation = validateSkillForm(payload);
    if (!validation.isValid) {
      const firstMsg = Object.values(validation.errors)[0];
      showAlert(detailAlert, firstMsg, 'error');
      return;
    }

    setButtonLoading(
      detailSaveProgressBtn,
      true,
      'Updating...',
      'Update Progress'
    );
    const { skill: updated, error } = await updateSkill(
      skill.id,
      userId,
      payload
    );
    setButtonLoading(
      detailSaveProgressBtn,
      false,
      'Updating...',
      'Update Progress'
    );

    if (error) {
      showAlert(
        detailAlert,
        formatSkillErrorMessage(error, 'update progress'),
        'error'
      );
      return;
    }

    const nextSkills = skills.map((item) =>
      item.id === updated.id ? updated : item
    );
    appStore.setState({ skills: nextSkills });
    renderDashboardSummary(nextSkills);
    renderSkillsList();
    renderSkillDetail(updated.id);
    showAlert(detailAlert, 'Progress updated and saved.', 'success');
  });

  return {
    loadUserSkills,
    renderSkillsList,
    renderSkillDetail,
    renderDashboardSummary,
    clearSkills: () => {
      activeDetailSkillId = null;
      skillsLoadError = false;
      skillsErrorMessage = '';
      appStore.setState({ skills: [], skillsLoading: false });
      renderDashboardSummary([]);
      renderSkillsList();
    },
  };
}
