/** Values of HOST that mean "every network interface". */
const EVERY_INTERFACE = new Set(['0.0.0.0', '::']);

/**
 * The addresses to open the page at, printed at startup so nobody has to work them out.
 *
 * @param {object} where
 * @param {string} where.host address the server listens on
 * @param {number} where.port
 * @param {string} where.hostname this computer's name, as os.hostname() gives it
 * @param {ReturnType<typeof import('node:os').networkInterfaces>} where.interfaces
 * @returns {string[]}
 */
export function reachableUrls({ host, port, hostname, interfaces }) {
  // Listening on one address, the names and addresses guessed below would not answer.
  if (!EVERY_INTERFACE.has(host)) return [`http://${host.includes(':') ? `[${host}]` : host}:${port}`];

  const name = hostname.replace(/\.local$/, '').toLowerCase();
  const urls = [`http://localhost:${port}`, `http://${name}:${port}`];
  for (const addresses of Object.values(interfaces)) {
    for (const { family, address } of addresses ?? []) {
      if (family === 'IPv4' && isTailscale(address)) urls.push(`http://${address}:${port}`);
    }
  }
  return urls;
}

/** Tailscale hands out addresses in 100.64.0.0/10. */
function isTailscale(address) {
  const [first, second] = address.split('.').map(Number);
  return first === 100 && second >= 64 && second <= 127;
}
