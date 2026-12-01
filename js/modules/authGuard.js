/**
 * Route protection and authentication redirect rules.
 */

export const PUBLIC_AUTH_ROUTES = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
];

export const PROTECTED_ROUTES = [
  '/',
  '/skills',
  '/planner',
  '/practice',
  '/analytics',
  '/profile',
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

/**
 * Determines whether navigation should redirect based on authentication state.
 * Returns a target hash path (e.g., '/login' or '/') or null if allowed.
 */
export function resolveAuthRedirect(
  route,
  isAuthenticated,
  isRecoveryMode = false
) {
  if (isRecoveryMode) {
    return route === '/reset-password' ? null : '/reset-password';
  }

  if (!isAuthenticated) {
    return isPublicAuthRoute(route) ? null : '/login';
  }

  if (isPublicAuthRoute(route)) {
    return '/';
  }

  return isProtectedRoute(route) ? null : '/';
}
