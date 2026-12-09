/** What zigbee-herdsman 11.3.0 lists in its package.json: up to Node 26.2. */
const LAST_LISTED = [26, 2];
/** From 26.4 the serial library misses data (node-serialport issue 3148); Node fixed it in 26.13. */
const BROKEN = { from: [26, 4], to: [26, 12] };

const order = (a, b) => a[0] - b[0] || a[1] - b[1];

/**
 * How well a Node version suits the Zigbee stack. Also used by scripts/service.js, so it must not
 * import the stack.
 * @param {string} version e.g. "24.23.0"
 * @returns {'listed' | 'unlisted' | 'broken'}
 */
export function zigbeeNode(version) {
  const at = version.split('.').map(Number);
  if (order(at, LAST_LISTED) <= 0) return 'listed';
  return order(at, BROKEN.from) >= 0 && order(at, BROKEN.to) <= 0 ? 'broken' : 'unlisted';
}
