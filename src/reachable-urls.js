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

  // The short name only: with a network's own domain on it (name.lan), the server would refuse
  // the address as one that could belong to a website (see OWN_HOST in http-server.js).
  const name = hostname.split('.')[0].toLowerCase();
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

/**
 * This server's address on the tailnet, for the instructions that set up a phone's Shortcuts.
 * @returns {string | null} null when this computer has no Tailscale address
 */
export function tailnetUrl({ port, interfaces }) {
  for (const addresses of Object.values(interfaces)) {
    for (const { family, address } of addresses ?? []) {
      if (family === 'IPv4' && isTailscale(address)) return `http://${address}:${port}`;
    }
  }
  return null;
}
