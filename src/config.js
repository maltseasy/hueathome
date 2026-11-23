import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Reads all settings from environment variables, in one place.
 *   PORT       port to listen on (default 8787)
 *   HOST       address to listen on (default 0.0.0.0 = every network interface)
 *   DATA_DIR   where pairing details are saved (default ./data)
 *   LOG_LEVEL  debug | info | warn | error | silent (default info)
 */
export function loadConfig(env = process.env) {
  const port = Number(env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a whole number between 1 and 65535, got "${env.PORT}"`);
  }
  return {
    port,
    host: env.HOST || '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
    publicDir: path.join(ROOT, 'public'),
    logLevel: env.LOG_LEVEL || 'info',
  };
}
