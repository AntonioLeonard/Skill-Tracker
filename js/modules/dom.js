/**
 * Reusable DOM utility helpers.
 */

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

export function setText(element, text) {
  if (!element) return;
  element.textContent = text;
}

export function setBadge(element, { text, variant = 'neutral' }) {
  if (!element) return;
  element.textContent = text;
  element.className = `badge badge--${variant}`;
}

export function showAlert(element, message, variant = 'info') {
  if (!element) return;
  element.textContent = message;
  element.className = `alert alert--${variant}`;
  element.hidden = false;
}

export function hideAlert(element) {
  if (!element) return;
  element.textContent = '';
  element.hidden = true;
}

export function setFieldError(inputEl, errorEl, message = '') {
  const hasError = Boolean(message);
  if (inputEl) {
    inputEl.classList.toggle('is-invalid', hasError);
    inputEl.setAttribute('aria-invalid', String(hasError));
  }
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.hidden = !hasError;
  }
}

export function clearFormErrors(fieldPairs = []) {
  for (const { input, error } of fieldPairs) {
    setFieldError(input, error, '');
  }
}

export function setButtonLoading(buttonEl, isLoading, loadingLabel, idleLabel) {
  if (!buttonEl) return;
  buttonEl.disabled = isLoading;
  buttonEl.textContent = isLoading ? loadingLabel : idleLabel;
}

export function getInitials(name = '', email = '') {
  const source = (name || email || 'IL').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}
