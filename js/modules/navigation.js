import { getInitials, qs, qsa, setText } from './dom.js';
import {
  extractSkillIdFromRoute,
  isPublicAuthRoute,
  ROLES,
} from './authGuard.js';

const BREADCRUMB_BY_ROUTE = {
  '/': 'Workspace / Overview',
  '/skills': 'Workspace / My Skills',
  '/skill-detail': 'Workspace / My Skills / Skill Plan',
  '/planner': 'Workspace / 12-Week Planner',
  '/practice': 'Workspace / Daily Progress',
  '/analytics': 'Workspace / History & Analytics',
  '/profile': 'Workspace / Profile',
};

/**
 * Manages role-specific shell visibility (auth, learner, admin, professor),
 * responsive mobile drawer state, and route-based view synchronization.
 */
export function initNavigation() {
  const authShell = qs('#auth-shell');
  const workspaceShell = qs('#workspace-shell');
  const adminShell = qs('#admin-shell');
  const professorShell = qs('#professor-shell');

  const sidebar = qs('#sidebar');
  const sidebarBackdrop = qs('#sidebar-backdrop');
  const sidebarToggleBtn = qs('#sidebar-toggle-btn');
  const sidebarCloseBtn = qs('#sidebar-close-btn');

  // Build a glass PillNav from the existing role navigation links. The original
  // links remain the source of truth, so hashes, permissions and route handlers stay unchanged.
  function mountArenaPillNav(shellSelector, sidebarSelector, roleLabel) {
    const shell = qs(shellSelector);
    const sidebarNav = qs(`${sidebarSelector} .sidebar__nav`);
    const topbar = qs(`${shellSelector} .topbar`);
    if (!shell || !sidebarNav || !topbar || topbar.querySelector('.arena-pill-nav')) return;

    const nav = document.createElement('nav');
    nav.className = 'arena-pill-nav';
    nav.setAttribute('aria-label', `${roleLabel} navigation`);

    const brand = document.createElement('a');
    brand.className = 'arena-pill-nav__brand';
    brand.href = sidebarSelector === '#sidebar' ? '#/' : sidebarSelector === '#admin-sidebar' ? '#/admin' : '#/professor';
    brand.innerHTML = '<span class="arena-pill-nav__crest" aria-hidden="true">★</span><span class="arena-pill-nav__brand-copy"><strong>SKILL TRACKER</strong><small>ROAD TO GLORY</small></span>';

    const track = document.createElement('div');
    track.className = 'arena-pill-nav__track';
    const links = [...sidebarNav.querySelectorAll('a[href^="#/"]')];
    links.forEach((source) => {
      const item = document.createElement('a');
      item.className = 'arena-pill-nav__item';
      item.href = source.getAttribute('href');
      item.dataset.pillHref = item.href.split('#').pop() || '/';
      const icon = source.querySelector('svg');
      if (icon) {
        const iconClone = icon.cloneNode(true);
        iconClone.removeAttribute('class');
        item.appendChild(iconClone);
      }
      const label = document.createElement('span');
      label.textContent = source.querySelector('span:last-child')?.textContent?.trim() || source.textContent.trim();
      item.appendChild(label);
      track.appendChild(item);
    });

    const role = document.createElement('span');
    role.className = 'arena-pill-nav__role';
    role.textContent = roleLabel;
    nav.append(brand, track);

    // Keep the existing role-specific logout handlers, but place their buttons
    // directly beside the module links in the visible top navigation.
    const logoutButton = qs(sidebarSelector).querySelector(
      '#sidebar-logout-btn, #admin-nav-logout-btn, #prof-logout-btn'
    );
    if (logoutButton) {
      logoutButton.classList.add('arena-pill-nav__logout');
      logoutButton.setAttribute('aria-label', 'Sign out of Skill Tracker');
      const logoutLabel = logoutButton.querySelector('span');
      if (logoutLabel) logoutLabel.textContent = 'Sign out';
      else logoutButton.textContent = 'Sign out';
      nav.appendChild(logoutButton);
    }
    nav.appendChild(role);

    topbar.insertBefore(nav, topbar.firstChild);
  }

  mountArenaPillNav('#workspace-shell', '#sidebar', 'LEARNER ARENA');
  mountArenaPillNav('#admin-shell', '#admin-sidebar', 'COMMAND CENTER');
  mountArenaPillNav('#professor-shell', '#prof-sidebar', 'FACULTY MONITOR');

  function syncPillNav(activeRoute) {
    document.body.dataset.arenaRoute = activeRoute || '/';
    for (const item of qsa('.arena-pill-nav__item')) {
      const target = item.dataset.pillHref;
      const active = target === activeRoute || (activeRoute.startsWith('/skill-detail') && target === '/skills');
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }
  window.addEventListener('hashchange', () => syncPillNav(window.location.hash.replace(/^#/, '') || '/'));
  syncPillNav(window.location.hash.replace(/^#/, '') || '/');

  function setMobileSidebarOpen(isOpen) {
    if (sidebar) sidebar.classList.toggle('is-open', isOpen);
    if (sidebarBackdrop) sidebarBackdrop.classList.toggle('is-visible', isOpen);
    if (sidebarToggleBtn) {
      sidebarToggleBtn.setAttribute('aria-expanded', String(isOpen));
    }
  }

  sidebarToggleBtn?.addEventListener('click', () => {
    const nextOpen = !sidebar?.classList.contains('is-open');
    setMobileSidebarOpen(nextOpen);
  });

  sidebarCloseBtn?.addEventListener('click', () => setMobileSidebarOpen(false));
  sidebarBackdrop?.addEventListener('click', () => setMobileSidebarOpen(false));

  for (const item of qsa('#workspace-shell .nav-item')) {
    item.addEventListener('click', () => setMobileSidebarOpen(false));
  }

  // Generic mobile drawer wiring for Admin & Professor sidebars
  for (const toggle of qsa('[data-drawer-toggle]')) {
    toggle.addEventListener('click', () => {
      const targetSelector = toggle.dataset.drawerToggle;
      const targetSidebar = qs(targetSelector);
      const backdropSelector = toggle.dataset.drawerBackdrop;
      const targetBackdrop = backdropSelector ? qs(backdropSelector) : null;
      const nextOpen = !targetSidebar?.classList.contains('is-open');
      targetSidebar?.classList.toggle('is-open', nextOpen);
      targetBackdrop?.classList.toggle('is-visible', nextOpen);
      toggle.setAttribute('aria-expanded', String(nextOpen));
    });
  }

  for (const closeBtn of qsa('[data-drawer-close]')) {
    closeBtn.addEventListener('click', () => {
      const targetSidebar = qs(closeBtn.dataset.drawerClose);
      const backdropSelector = closeBtn.dataset.drawerBackdrop;
      const targetBackdrop = backdropSelector ? qs(backdropSelector) : null;
      targetSidebar?.classList.remove('is-open');
      targetBackdrop?.classList.remove('is-visible');
    });
  }

  for (const backdrop of qsa('#admin-sidebar-backdrop, #prof-sidebar-backdrop')) {
    backdrop.addEventListener('click', () => {
      qs('#admin-sidebar')?.classList.remove('is-open');
      qs('#prof-sidebar')?.classList.remove('is-open');
      backdrop.classList.remove('is-visible');
    });
  }

  for (const item of qsa('.admin-nav-item, .prof-nav-item')) {
    item.addEventListener('click', () => {
      qs('#admin-sidebar')?.classList.remove('is-open');
      qs('#prof-sidebar')?.classList.remove('is-open');
      qs('#admin-sidebar-backdrop')?.classList.remove('is-visible');
      qs('#prof-sidebar-backdrop')?.classList.remove('is-visible');
    });
  }

  function syncShell(
    isAuthenticated,
    isRecoveryMode = false,
    role = ROLES.LEARNER
  ) {
    const showWorkspace = isAuthenticated && !isRecoveryMode;
    if (authShell) authShell.hidden = showWorkspace;
    if (workspaceShell) {
      workspaceShell.hidden = !(showWorkspace && role === ROLES.LEARNER);
    }
    if (adminShell) {
      adminShell.hidden = !(showWorkspace && role === ROLES.SUPER_ADMIN);
    }
    if (professorShell) {
      professorShell.hidden = !(showWorkspace && role === ROLES.PROFESSOR);
    }
    setMobileSidebarOpen(false);
  }

  function syncActiveRoute(activeRoute, metadata = {}) {
    setMobileSidebarOpen(false);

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
      if (item.dataset.route) {
        item.classList.toggle('is-active', item.dataset.route === targetNavRoute);
      }
    }

    const panels = qsa('.view-panel');
    for (const panel of panels) {
      panel.hidden = panel.dataset.view !== targetView;
    }

    const titleEl = qs('#page-title');
    const subtitleEl = qs('#page-subtitle');
    const breadcrumbEl = qs('#page-breadcrumb');
    if (titleEl && metadata.title) {
      titleEl.textContent = metadata.title;
    }
    if (subtitleEl && metadata.subtitle) {
      subtitleEl.textContent = metadata.subtitle;
    }
    if (breadcrumbEl) {
      breadcrumbEl.textContent =
        BREADCRUMB_BY_ROUTE[targetView] || 'Workspace / Overview';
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
