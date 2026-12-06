/**
 * Route protection, role-based access isolation, and authentication redirect rules.
 */

export const ROLES = {
  LEARNER: 'learner',
  PROFESSOR: 'professor',
  SUPER_ADMIN: 'super_admin',
};

export const PUBLIC_AUTH_ROUTES = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/professor-login',
];

export const PROTECTED_ROUTES = [
  '/',
  '/skills',
  '/planner',
  '/practice',
  '/analytics',
  '/profile',
];

export const ADMIN_ROUTES = [
  '/admin',
  '/admin/users',
  '/admin/logins',
  '/admin/monitoring',
  '/admin/weekly',
  '/admin/daily',
];

export const PROFESSOR_ROUTES = [
  '/professor',
  '/professor/plans',
  '/professor/daily',
  '/professor/weekly',
  '/professor/analytics',
];

const SKILL_DETAIL_ROUTE_REGEX = /^\/skills\/([a-zA-Z0-9_-]+)$/;

export function isPublicAuthRoute(route) {
  return PUBLIC_AUTH_ROUTES.includes(route);
}

export function extractSkillIdFromRoute(route) {
  const match = SKILL_DETAIL_ROUTE_REGEX.exec(route || '');
  return match ? match[1] : null;
}

export function isProtectedRoute(route) {
  return (
    PROTECTED_ROUTES.includes(route) || Boolean(extractSkillIdFromRoute(route))
  );
}

export function isAdminRoute(route) {
  return ADMIN_ROUTES.includes(route);
}

export function isProfessorRoute(route) {
  return PROFESSOR_ROUTES.includes(route);
}

export function getHomeRouteForRole(role) {
  if (role === ROLES.SUPER_ADMIN) return '/admin';
  if (role === ROLES.PROFESSOR) return '/professor';
  return '/';
}

/**
 * Backward-compatible route redirect check for learner routes.
 */
export function resolveAuthRedirect(
  route,
  isAuthenticated,
  isRecoveryMode = false,
  role = ROLES.LEARNER
) {
  if (isRecoveryMode) {
    return route === '/reset-password' ? null : '/reset-password';
  }

  if (!isAuthenticated) {
    return isPublicAuthRoute(route) ? null : '/login';
  }

  const homeRoute = getHomeRouteForRole(role);

  if (isPublicAuthRoute(route)) {
    return homeRoute;
  }

  if (role === ROLES.SUPER_ADMIN) {
    return isAdminRoute(route) ? null : '/admin';
  }

  if (role === ROLES.PROFESSOR) {
    return isProfessorRoute(route) ? null : '/professor';
  }

  // Learners cannot access Super Admin or Professor-only routes
  if (isAdminRoute(route) || isProfessorRoute(route)) {
    return '/';
  }

  return isProtectedRoute(route) ? null : '/';
}
