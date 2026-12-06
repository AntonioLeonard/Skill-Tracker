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
import {
  loginWithEmail,
  registerWithEmail,
  sendPasswordReset,
  updatePassword,
} from '../services/authService.js';
import {
  loginProfessorWithCode,
  loginSuperAdmin,
  recordAuthAuditEvent,
} from '../services/roleAuthService.js';
import {
  validateForgotPasswordForm,
  validateLoginForm,
  validatePasswordUpdateForm,
  validateRegisterForm,
} from '../utils/validators.js';

const EYE_OPEN_SVG = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
`;

const EYE_CLOSED_SVG = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
    <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
    <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
    <line x1="2" x2="22" y1="2" y2="22" />
  </svg>
`;

function initPasswordToggles() {
  const toggles = qsa('[data-password-toggle]');
  for (const button of toggles) {
    button.addEventListener('click', () => {
      const targetId = button.dataset.passwordToggle;
      const input = qs(`#${targetId}`);
      if (!input) return;

      const nextIsVisible = input.type === 'password';
      input.type = nextIsVisible ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(nextIsVisible));
      button.setAttribute(
        'aria-label',
        nextIsVisible ? 'Hide password' : 'Show password'
      );
      button.innerHTML = nextIsVisible ? EYE_CLOSED_SVG : EYE_OPEN_SVG;
    });
  }
}

/**
 * Wires Learner Login, Hidden 3-Click Super Admin Login, Professor Login,
 * Registration, Forgot Password, Password Reset, and Logout flows.
 */
export function initAuthController({
  onAuthSuccess,
  onAdminAuthSuccess,
  onProfessorAuthSuccess,
  onRecoveryComplete,
  onLogout,
} = {}) {
  initPasswordToggles();

  // 1. Learner Login + Hidden Super Admin 3-Click Activation
  const loginHeading = qs('#login-heading');
  const loginSubtitle = qs('#login-subtitle');
  const loginForm = qs('#login-form');
  const loginFooter = qs('#login-footer');
  const loginAlert = qs('#login-alert');
  const loginEmail = qs('#login-email');
  const loginPassword = qs('#login-password');
  const loginEmailErr = qs('#login-email-error');
  const loginPasswordErr = qs('#login-password-error');
  const loginSubmitBtn = qs('#login-submit-btn');

  const adminPanel = qs('#super-admin-login-panel');
  const adminForm = qs('#super-admin-login-form');
  const adminAlert = qs('#admin-login-alert');
  const adminPasswordInput = qs('#admin-password-input');
  const adminPasswordErr = qs('#admin-password-error');
  const adminUnlockBtn = qs('#admin-unlock-btn');
  const adminBackBtn = qs('#admin-back-btn');

  let signInClickTimestamps = [];

  function setSuperAdminMode(enabled) {
    hideAlert(loginAlert);
    hideAlert(adminAlert);
    clearFormErrors([
      { input: loginEmail, error: loginEmailErr },
      { input: loginPassword, error: loginPasswordErr },
      { input: adminPasswordInput, error: adminPasswordErr },
    ]);

    if (loginForm) loginForm.hidden = enabled;
    if (loginFooter) loginFooter.hidden = enabled;
    if (adminPanel) adminPanel.hidden = !enabled;

    if (enabled) {
      setText(loginHeading, 'Super Admin Access');
      setText(
        loginSubtitle,
        'Enter the Super Admin password to unlock the dashboard.'
      );
      adminPasswordInput?.focus();
    } else {
      setText(loginHeading, 'Sign In');
      setText(
        loginSubtitle,
        'Access your skill tracker and learning progress.'
      );
      adminForm?.reset();
      signInClickTimestamps = [];
    }
  }

  // Activate Super Admin mode when "Sign In" is clicked 3 times within 1.5s
  loginHeading?.addEventListener('click', () => {
    if (adminPanel && !adminPanel.hidden) return;
    const now = Date.now();
    signInClickTimestamps = signInClickTimestamps.filter((ts) => now - ts < 1500);
    signInClickTimestamps.push(now);
    if (signInClickTimestamps.length >= 3) {
      signInClickTimestamps = [];
      setSuperAdminMode(true);
    }
  });

  adminBackBtn?.addEventListener('click', () => {
    setSuperAdminMode(false);
  });

  adminForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(adminAlert);
    clearFormErrors([{ input: adminPasswordInput, error: adminPasswordErr }]);

    const password = adminPasswordInput?.value || '';
    if (!password) {
      setFieldError(
        adminPasswordInput,
        adminPasswordErr,
        'Please enter the Super Admin password.'
      );
      return;
    }

    setButtonLoading(
      adminUnlockBtn,
      true,
      'Unlocking...',
      'Unlock Dashboard'
    );
    const { adminSession, error } = await loginSuperAdmin(password);
    setButtonLoading(
      adminUnlockBtn,
      false,
      'Unlocking...',
      'Unlock Dashboard'
    );

    if (error || !adminSession) {
      showAlert(
        adminAlert,
        error?.message || 'Incorrect Super Admin password.',
        'error'
      );
      return;
    }

    adminForm.reset();
    setSuperAdminMode(false);
    if (typeof onAdminAuthSuccess === 'function') {
      await onAdminAuthSuccess({ adminSession });
    }
  });

  loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(loginAlert);
    clearFormErrors([
      { input: loginEmail, error: loginEmailErr },
      { input: loginPassword, error: loginPasswordErr },
    ]);

    const payload = {
      email: loginEmail?.value || '',
      password: loginPassword?.value || '',
    };

    const validation = validateLoginForm(payload);
    if (!validation.isValid) {
      setFieldError(loginEmail, loginEmailErr, validation.errors.email);
      setFieldError(loginPassword, loginPasswordErr, validation.errors.password);
      return;
    }

    setButtonLoading(loginSubmitBtn, true, 'Signing in...', 'Sign In');
    const { session, error } = await loginWithEmail(payload);
    setButtonLoading(loginSubmitBtn, false, 'Signing in...', 'Sign In');

    if (error) {
      showAlert(loginAlert, error.message, 'error');
      recordAuthAuditEvent({
        eventType: 'auth.login.failed',
        email: payload.email,
      });
      return;
    }

    loginForm.reset();
    if (typeof onAuthSuccess === 'function') {
      await onAuthSuccess(session);
    }
  });

  // 1b. Professor Login Form
  const profForm = qs('#prof-login-form');
  const profAlert = qs('#prof-login-alert');
  const profNameInput = qs('#prof-name-input');
  const profCodeInput = qs('#prof-code-input');
  const profNameErr = qs('#prof-name-error');
  const profCodeErr = qs('#prof-code-error');
  const profLoginBtn = qs('#prof-login-btn');

  profForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(profAlert);
    clearFormErrors([
      { input: profNameInput, error: profNameErr },
      { input: profCodeInput, error: profCodeErr },
    ]);

    const emailOrAddress = (profNameInput?.value || '').trim();
    const accessCode = profCodeInput?.value || '';

    let hasError = false;
    if (emailOrAddress.length < 2) {
      setFieldError(
        profNameInput,
        profNameErr,
        'Please enter an email or identifier (at least 2 characters).'
      );
      hasError = true;
    }
    if (!accessCode) {
      setFieldError(
        profCodeInput,
        profCodeErr,
        'Please enter the professor access code.'
      );
      hasError = true;
    }
    if (hasError) return;

    setButtonLoading(
      profLoginBtn,
      true,
      'Verifying access...',
      'Sign in as Professor'
    );
    const { professorSession, error } = await loginProfessorWithCode({
      emailOrAddress,
      accessCode,
    });
    setButtonLoading(
      profLoginBtn,
      false,
      'Verifying access...',
      'Sign in as Professor'
    );

    if (error || !professorSession) {
      showAlert(
        profAlert,
        error?.message || 'Invalid professor access code.',
        'error'
      );
      return;
    }

    profForm.reset();
    if (typeof onProfessorAuthSuccess === 'function') {
      await onProfessorAuthSuccess(professorSession);
    }
  });

  // 2. Registration Form
  const registerForm = qs('#register-form');
  const registerAlert = qs('#register-alert');
  const registerName = qs('#register-name');
  const registerEmail = qs('#register-email');
  const registerPassword = qs('#register-password');
  const registerConfirm = qs('#register-confirm-password');
  const registerNameErr = qs('#register-name-error');
  const registerEmailErr = qs('#register-email-error');
  const registerPasswordErr = qs('#register-password-error');
  const registerConfirmErr = qs('#register-confirm-password-error');
  const registerSubmitBtn = qs('#register-submit-btn');

  registerForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(registerAlert);
    clearFormErrors([
      { input: registerName, error: registerNameErr },
      { input: registerEmail, error: registerEmailErr },
      { input: registerPassword, error: registerPasswordErr },
      { input: registerConfirm, error: registerConfirmErr },
    ]);

    const payload = {
      fullName: registerName?.value || '',
      email: registerEmail?.value || '',
      password: registerPassword?.value || '',
      confirmPassword: registerConfirm?.value || '',
    };

    const validation = validateRegisterForm(payload);
    if (!validation.isValid) {
      setFieldError(registerName, registerNameErr, validation.errors.fullName);
      setFieldError(registerEmail, registerEmailErr, validation.errors.email);
      setFieldError(
        registerPassword,
        registerPasswordErr,
        validation.errors.password
      );
      setFieldError(
        registerConfirm,
        registerConfirmErr,
        validation.errors.confirmPassword
      );
      return;
    }

    setButtonLoading(
      registerSubmitBtn,
      true,
      'Creating account...',
      'Create account'
    );
    const { user, session, error } = await registerWithEmail(payload);
    setButtonLoading(
      registerSubmitBtn,
      false,
      'Creating account...',
      'Create account'
    );

    if (error) {
      showAlert(registerAlert, error.message, 'error');
      return;
    }

    registerForm.reset();

    if (session) {
      if (typeof onAuthSuccess === 'function') {
        await onAuthSuccess(session);
      }
      return;
    }

    if (user) {
      showAlert(
        registerAlert,
        'Account created! Please check your email inbox to confirm your address before signing in.',
        'success'
      );
    }
  });

  // 3. Forgot Password Form
  const forgotForm = qs('#forgot-password-form');
  const forgotAlert = qs('#forgot-alert');
  const forgotEmail = qs('#forgot-email');
  const forgotEmailErr = qs('#forgot-email-error');
  const forgotSubmitBtn = qs('#forgot-submit-btn');

  forgotForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(forgotAlert);
    clearFormErrors([{ input: forgotEmail, error: forgotEmailErr }]);

    const payload = { email: forgotEmail?.value || '' };
    const validation = validateForgotPasswordForm(payload);
    if (!validation.isValid) {
      setFieldError(forgotEmail, forgotEmailErr, validation.errors.email);
      return;
    }

    const redirectTo = `${window.location.origin}${window.location.pathname}#/reset-password`;
    setButtonLoading(
      forgotSubmitBtn,
      true,
      'Sending reset link...',
      'Send reset link'
    );
    const { error } = await sendPasswordReset(payload.email, redirectTo);
    setButtonLoading(
      forgotSubmitBtn,
      false,
      'Sending reset link...',
      'Send reset link'
    );

    if (error) {
      showAlert(forgotAlert, error.message, 'error');
      return;
    }

    showAlert(
      forgotAlert,
      'If an account exists for that email, a password reset link has been sent.',
      'success'
    );
    forgotForm.reset();
  });

  // 4. Reset Password Completion Form
  const resetForm = qs('#reset-password-form');
  const resetAlert = qs('#reset-alert');
  const resetPassword = qs('#reset-password');
  const resetConfirm = qs('#reset-confirm-password');
  const resetPasswordErr = qs('#reset-password-error');
  const resetConfirmErr = qs('#reset-confirm-password-error');
  const resetSubmitBtn = qs('#reset-submit-btn');

  resetForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideAlert(resetAlert);
    clearFormErrors([
      { input: resetPassword, error: resetPasswordErr },
      { input: resetConfirm, error: resetConfirmErr },
    ]);

    const payload = {
      password: resetPassword?.value || '',
      confirmPassword: resetConfirm?.value || '',
    };

    const validation = validatePasswordUpdateForm(payload);
    if (!validation.isValid) {
      setFieldError(resetPassword, resetPasswordErr, validation.errors.password);
      setFieldError(
        resetConfirm,
        resetConfirmErr,
        validation.errors.confirmPassword
      );
      return;
    }

    setButtonLoading(
      resetSubmitBtn,
      true,
      'Updating password...',
      'Update password'
    );
    const { error } = await updatePassword(payload.password);
    setButtonLoading(
      resetSubmitBtn,
      false,
      'Updating password...',
      'Update password'
    );

    if (error) {
      showAlert(resetAlert, error.message, 'error');
      return;
    }

    resetForm.reset();
    showAlert(
      resetAlert,
      'Password updated successfully. Redirecting to dashboard...',
      'success'
    );
    if (typeof onRecoveryComplete === 'function') {
      await onRecoveryComplete();
    }
  });

  // 5. Learner Logout Buttons (handled via centralized onLogout)
  const logoutButtons = [
    qs('#sidebar-logout-btn'),
    qs('#profile-logout-btn'),
  ].filter(Boolean);

  for (const btn of logoutButtons) {
    btn.addEventListener('click', () => {
      onLogout?.();
    });
  }

  return {
    resetToNormalLogin: () => setSuperAdminMode(false),
  };
}
