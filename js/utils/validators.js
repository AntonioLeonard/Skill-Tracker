/**
 * Reusable validation helpers for configuration, auth, profile, and skill forms.
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;

export const SKILL_LEVELS = [
  'Beginner',
  'Elementary',
  'Intermediate',
  'Advanced',
  'Expert',
];

export const SKILL_STATUSES = [
  'not_started',
  'in_progress',
  'completed',
  'paused',
];

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isValidHttpUrl(value) {
  if (!isNonEmptyString(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isPlaceholderValue(value, placeholders = []) {
  if (!isNonEmptyString(value)) return true;
  const normalized = value.trim();
  return placeholders.some((placeholder) => normalized === placeholder);
}

export function isValidEmail(value) {
  return isNonEmptyString(value) && EMAIL_REGEX.test(value.trim());
}

export function validateLoginForm({ email = '', password = '' } = {}) {
  const errors = {};

  if (!isValidEmail(email)) {
    errors.email = 'Please enter a valid email address.';
  }

  if (!isNonEmptyString(password)) {
    errors.password = 'Please enter your password.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateRegisterForm({
  fullName = '',
  email = '',
  password = '',
  confirmPassword = '',
} = {}) {
  const errors = {};

  if (!isNonEmptyString(fullName) || fullName.trim().length < 2) {
    errors.fullName = 'Please enter your full name (at least 2 characters).';
  }

  if (!isValidEmail(email)) {
    errors.email = 'Please enter a valid email address.';
  }

  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }

  if (confirmPassword !== password) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateForgotPasswordForm({ email = '' } = {}) {
  const errors = {};

  if (!isValidEmail(email)) {
    errors.email = 'Please enter the email address associated with your account.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validatePasswordUpdateForm({
  password = '',
  confirmPassword = '',
} = {}) {
  const errors = {};

  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }

  if (confirmPassword !== password) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateProfileForm({
  fullName = '',
  learningFocus = '',
  weeklyGoalHours = '',
} = {}) {
  const errors = {};

  if (!isNonEmptyString(fullName) || fullName.trim().length < 2) {
    errors.fullName = 'Full name must be at least 2 characters.';
  }

  if (typeof learningFocus === 'string' && learningFocus.trim().length > 120) {
    errors.learningFocus = 'Learning focus must be 120 characters or fewer.';
  }

  const parsedHours = Number(weeklyGoalHours);
  if (
    weeklyGoalHours === '' ||
    Number.isNaN(parsedHours) ||
    parsedHours < 0 ||
    parsedHours > 168
  ) {
    errors.weeklyGoalHours = 'Weekly goal must be a number between 0 and 168.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateSkillForm({
  name = '',
  category = '',
  currentLevel = '',
  targetLevel = '',
  startDate = '',
  targetDate = '',
  objective = '',
  status = 'in_progress',
  progressPercentage = 0,
} = {}) {
  const errors = {};

  if (!isNonEmptyString(name) || name.trim().length < 2) {
    errors.name = 'Skill name must be at least 2 characters.';
  }

  if (!isNonEmptyString(category)) {
    errors.category = 'Please select a skill category.';
  }

  if (!SKILL_LEVELS.includes(currentLevel)) {
    errors.currentLevel = 'Please select a valid current proficiency level.';
  }

  if (!SKILL_LEVELS.includes(targetLevel)) {
    errors.targetLevel = 'Please select a valid target proficiency level.';
  }

  if (!isNonEmptyString(startDate)) {
    errors.startDate = 'Please choose a start date.';
  }

  if (!isNonEmptyString(targetDate)) {
    errors.targetDate = 'Please choose a target completion date.';
  } else if (isNonEmptyString(startDate) && targetDate < startDate) {
    errors.targetDate =
      'Target completion date must be on or after the start date.';
  }

  if (!SKILL_STATUSES.includes(status)) {
    errors.status = 'Invalid learning status.';
  }

  const progressNum = Number(progressPercentage);
  if (
    progressPercentage === '' ||
    Number.isNaN(progressNum) ||
    !Number.isInteger(progressNum) ||
    progressNum < 0 ||
    progressNum > 100
  ) {
    errors.progressPercentage = 'Progress must be a whole number from 0 to 100.';
  }

  if (!isNonEmptyString(objective) || objective.trim().length < 3) {
    errors.objective = 'Please enter a brief personal learning objective.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export const TASK_PRIORITIES = ['Low', 'Medium', 'High'];
export const TASK_STATUSES = ['Not Started', 'In Progress', 'Completed'];

export function validateLearningPlanForm({
  title = '',
  startDate = '',
  targetDate = '',
} = {}) {
  const errors = {};

  if (!isNonEmptyString(title) || title.trim().length < 3) {
    errors.title = 'Plan title must be at least 3 characters.';
  }

  if (!isNonEmptyString(startDate)) {
    errors.startDate = 'Please select a start date.';
  }

  if (isNonEmptyString(targetDate) && isNonEmptyString(startDate) && targetDate < startDate) {
    errors.targetDate = 'Target completion date must be on or after the start date.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateTaskForm({
  title = '',
  skillId = '',
  weekNumber = '',
  plannedDate = '',
  deadline = '',
  priority = 'Medium',
  status = 'Not Started',
} = {}) {
  const errors = {};

  if (!isNonEmptyString(title) || title.trim().length < 2) {
    errors.title = 'Task title must be at least 2 characters.';
  }

  if (!isNonEmptyString(skillId)) {
    errors.skillId = 'Please select an associated skill.';
  }

  const weekNum = Number(weekNumber);
  if (!Number.isInteger(weekNum) || weekNum < 1 || weekNum > 12) {
    errors.weekNumber = 'Week number must be between 1 and 12.';
  }

  if (!isNonEmptyString(plannedDate)) {
    errors.plannedDate = 'Please select a planned date.';
  }

  if (!isNonEmptyString(deadline)) {
    errors.deadline = 'Please select a deadline.';
  } else if (isNonEmptyString(plannedDate) && deadline < plannedDate) {
    errors.deadline = 'Deadline must be on or after the planned date.';
  }

  if (!TASK_PRIORITIES.includes(priority)) {
    errors.priority = 'Please select a valid priority.';
  }

  if (!TASK_STATUSES.includes(status)) {
    errors.status = 'Please select a valid completion status.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateDailyLogForm({
  logDate = '',
  skillId = '',
  topicLearned = '',
  durationMinutes = '',
  summary = '',
  resourceUrl = '',
  evidenceUrl = '',
  taskStatus = 'In Progress',
} = {}) {
  const errors = {};

  if (!isNonEmptyString(logDate)) {
    errors.logDate = 'Please select a date.';
  }

  if (!isNonEmptyString(skillId)) {
    errors.skillId = 'Please select an associated skill.';
  }

  if (!isNonEmptyString(topicLearned) || topicLearned.trim().length < 2) {
    errors.topicLearned = 'Please enter the topic learned (at least 2 characters).';
  }

  const durationNum = Number(durationMinutes);
  if (
    durationMinutes === '' ||
    Number.isNaN(durationNum) ||
    !Number.isInteger(durationNum) ||
    durationNum <= 0 ||
    durationNum > 1440
  ) {
    errors.durationMinutes =
      'Time spent must be a whole number of minutes (1–1440).';
  }

  if (!isNonEmptyString(summary) || summary.trim().length < 3) {
    errors.summary = 'Please write a short learning summary.';
  }

  if (isNonEmptyString(resourceUrl) && !isValidHttpUrl(resourceUrl.trim())) {
    errors.resourceUrl = 'Resource URL must start with http:// or https://.';
  }

  if (isNonEmptyString(evidenceUrl) && !isValidHttpUrl(evidenceUrl.trim())) {
    errors.evidenceUrl = 'Evidence URL must start with http:// or https://.';
  }

  if (!TASK_STATUSES.includes(taskStatus)) {
    errors.taskStatus = 'Please select a valid task status.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}
