/**
 * Lightweight hash-based router for framework-free navigation.
 */
export function createRouter({ onRouteChange } = {}) {
  function parseHash() {
    const rawHash = window.location.hash.replace(/^#/, '');
    if (!rawHash) return '/';
    return rawHash.startsWith('/') ? rawHash : `/${rawHash}`;
  }

  function navigate(path) {
    const targetHash = `#${path.startsWith('/') ? path : `/${path}`}`;
    if (window.location.hash === targetHash) {
      resolveRoute();
      return;
    }
    window.location.hash = targetHash;
  }

  function resolveRoute() {
    const path = parseHash();
    if (typeof onRouteChange === 'function') {
      onRouteChange(path, navigate);
    }
  }

  function start() {
    window.addEventListener('hashchange', resolveRoute);
    resolveRoute();
  }

  function stop() {
    window.removeEventListener('hashchange', resolveRoute);
  }

  return {
    start,
    stop,
    navigate,
    getCurrentRoute: parseHash,
  };
}
