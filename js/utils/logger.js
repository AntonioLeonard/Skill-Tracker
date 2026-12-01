/**
 * Scoped console logger utility for consistent diagnostics.
 */
const PREFIX = '[SkillTracker]';

export const logger = {
  info(message, ...args) {
    console.info(`${PREFIX} ${message}`, ...args);
  },

  warn(message, ...args) {
    console.warn(`${PREFIX} ${message}`, ...args);
  },

  error(message, ...args) {
    console.error(`${PREFIX} ${message}`, ...args);
  },
};
