/** macOS's own tool that holds the Mac awake; `-w` makes it exit when the given process does. */
const CAFFEINATE = '/usr/bin/caffeinate';

/**
 * Holds the Mac awake (no idle sleep; the display may still sleep) for as long as this process
 * runs, by starting `caffeinate -i -w <pid>`. A sleep that happens anyway, such as a closed lid, is
 * covered by the scheduler's lateness rules. If caffeinate cannot start, the server carries on.
 * @param {{spawn: typeof import('node:child_process').spawn, pid: number,
 *   logger: import('./logger.js').Logger}} options
 */
export function keepAwake({ spawn, pid, logger }) {
  const child = spawn(CAFFEINATE, ['-i', '-w', String(pid)], { stdio: 'ignore' });
  child.on('error', (err) => logger.warn('Could not keep the Mac awake', { error: err.message }));
  child.on('spawn', () => logger.info('Keeping the Mac awake while the server runs'));
  child.unref();
  return child;
}
