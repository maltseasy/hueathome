/**
 * The one way the server reads the time or waits, so tests can move time on by hand
 * (test/support/fake-clock.js) instead of sleeping. ESLint keeps timers and Date.now out of src/.
 */
export const systemClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};
