import { getInitials, qs, qsa, setText } from './dom.js';
import { extractSkillIdFromRoute, isPublicAuthRoute } from './authGuard.js';

/**
 * Manages auth vs workspace shell visibility and route-based view synchronization.
 */
export function initNavigation() {
  const authShell = qs('#auth-shell');
  const workspaceShell = qs('#workspace-shell');

  function syncShell(isAuthenticated, isRecoveryMode = false) {
    const showWorkspace = isAuthenticated && !isRecoveryMode;
    if (authShell) authShell.hidden = showWorkspace;
    if (workspaceShell) workspaceShell.hidden = !showWorkspace;
  }

  function syncActiveRoute(activeRoute, metadata = {}) {
    if (isPublicAuthRoute(activeRoute)) {
      const authPanels = qsa('.auth-panel');
      for (const panel of authPanels) {
        panel.hidden = panel.dataset.authView !== activeRoute;
      }
      return;
    }

    const isSkillDetail = Boolean(extractSkillIdFromRoute(activeRoute));
    const targetNavRoute = isSkillDetail ? '/skills' : activeRoute;
    const targetView = isSkillDetail ? '/skill-detail' : activeRoute;

    const navItems = qsa('.nav-item');
    for (const item of navItems) {
      item.classList.toggle('is-active', item.dataset.route === targetNavRoute);
    }

    const panels = qsa('.view-panel');
    for (const panel of panels) {
      panel.hidden = panel.dataset.view !== targetView;
    }

    const titleEl = qs('#page-title');
    const subtitleEl = qs('#page-subtitle');
    if (titleEl && metadata.title) {
      titleEl.textContent = metadata.title;
    }
    if (subtitleEl && metadata.subtitle) {
      subtitleEl.textContent = metadata.subtitle;
    }
  }

  function syncUserSummary(user, profile) {
    const name =
      profile?.full_name ||
      user?.user_metadata?.full_name ||
      (user?.email ? user.email.split('@')[0] : 'Learner');
    const email = profile?.email || user?.email || 'Authenticated';

    setText(qs('#sidebar-user-avatar'), getInitials(name, email));
    setText(qs('#sidebar-user-name'), name);
    setText(qs('#sidebar-user-email'), email);
  }

  return {
    syncShell,
    syncActiveRoute,
    syncUserSummary,
  };
}
