import {
  clearFormErrors,
  getInitials,
  hideAlert,
  qs,
  setButtonLoading,
  setFieldError,
  setText,
  showAlert,
} from './dom.js';
import { ensureProfile, updateProfile } from '../services/profileService.js';
import { validateProfileForm } from '../utils/validators.js';
import { appStore } from './state.js';

function formatDate(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Wires profile loading, display rendering, and profile update submission.
 */
export function initProfileController({ onProfileUpdated } = {}) {
  const form = qs('#profile-form');
  const alertEl = qs('#profile-alert');
  const fullNameInput = qs('#profile-full-name');
  const emailInput = qs('#profile-email-readonly');
  const focusInput = qs('#profile-learning-focus');
  const goalInput = qs('#profile-weekly-goal');

  const fullNameErr = qs('#profile-full-name-error');
  const focusErr = qs('#profile-learning-focus-error');
  const goalErr = qs('#profile-weekly-goal-error');
  const submitBtn = qs('#profile-submit-btn');

  function renderProfile(user, profile) {
    const displayName =
      profile?.full_name ||
      user?.user_metadata?.full_name ||
      (user?.email ? user.email.split('@')[0] : 'Learner');
    const email = profile?.email || user?.email || '';
    const weeklyGoal = profile?.weekly_goal_hours ?? 5;

    setText(qs('#profile-avatar'), getInitials(displayName, email));
    setText(qs('#profile-display-name'), displayName);
    setText(qs('#profile-display-email'), email);
    setText(qs('#profile-goal-summary'), `${weeklyGoal} hrs / week`);
    setText(qs('#profile-updated-at'), formatDate(profile?.updated_at));

    if (fullNameInput) fullNameInput.value = displayName;
    if (emailInput) emailInput.value = email;
    if (focusInput) focusInput.value = profile?.learning_focus || '';
    if (goalInput) goalInput.value = String(weeklyGoal);
  }

  async function loadUserProfile(user) {
    if (!user) {
      appStore.setState({ profile: null });
      return null;
    }

    const { profile, error } = await ensureProfile(user);
    if (error) {
      showAlert(
        alertEl,
        `Could not load profile from database: ${error.message}`,
        'error'
      );
      renderProfile(user, null);
      return null;
    }

    appStore.setState({ profile });
    renderProfile(user, profile);
    return profile;
  }

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(alertEl);
    clearFormErrors([
      { input: fullNameInput, error: fullNameErr },
      { input: focusInput, error: focusErr },
      { input: goalInput, error: goalErr },
    ]);

    const { session } = appStore.getState();
    if (!session?.user?.id) {
      showAlert(alertEl, 'You must be signed in to update your profile.', 'error');
      return;
    }

    const payload = {
      fullName: fullNameInput?.value || '',
      learningFocus: focusInput?.value || '',
      weeklyGoalHours: goalInput?.value ?? '',
    };

    const validation = validateProfileForm(payload);
    if (!validation.isValid) {
      setFieldError(fullNameInput, fullNameErr, validation.errors.fullName);
      setFieldError(focusInput, focusErr, validation.errors.learningFocus);
      setFieldError(goalInput, goalErr, validation.errors.weeklyGoalHours);
      return;
    }

    setButtonLoading(submitBtn, true, 'Saving...', 'Save changes');
    const { profile, error } = await updateProfile(session.user.id, payload);
    setButtonLoading(submitBtn, false, 'Saving...', 'Save changes');

    if (error) {
      showAlert(alertEl, `Unable to update profile: ${error.message}`, 'error');
      return;
    }

    appStore.setState({ profile });
    renderProfile(session.user, profile);
    showAlert(alertEl, 'Profile updated successfully.', 'success');

    if (typeof onProfileUpdated === 'function') {
      onProfileUpdated(session.user, profile);
    }
  });

  return {
    loadUserProfile,
    renderProfile,
  };
}
