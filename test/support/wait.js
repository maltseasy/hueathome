// Waiting in tests in a way that does not depend on how fast or how busy the machine is.

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolves as soon as `condition` returns something truthy. For anything that is expected to
 * happen, use this rather than a fixed wait: on a busy machine timers fire late, and a fixed wait
 * then fails a test whose code is fine. Gives up quietly after `timeoutMs`, so the assertion that
 * follows reports what is actually missing.
 */
export async function until(condition, { timeoutMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await tick(1);
}
