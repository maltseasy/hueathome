import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../src/config.js';
import { ConfigStore } from '../../src/config-store.js';
import { DeviceHub } from '../../src/device-hub.js';
import { HueDriver } from '../../src/drivers/hue/hue-driver.js';
import { createHttpServer } from '../../src/http-server.js';
import { Logger } from '../../src/logger.js';

/**
 * Starts the real app on a random local port with a throwaway data folder.
 * Log lines are collected in `logs` instead of being printed.
 *
 * @param {object} [options]
 * @param {string} [options.discoveryUrl] where the Hue driver looks for bridges
 * @param {string} [options.dataDir] reuse a folder, e.g. to simulate a restart
 */
export async function startTestApp({ discoveryUrl, dataDir } = {}) {
  const ownsDataDir = !dataDir;
  dataDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  const logs = [];
  const logger = new Logger({ level: 'debug', write: (line) => logs.push(line) });

  const store = new ConfigStore(dataDir);
  const drivers = [new HueDriver({ store, logger: logger.child('hue'), discoveryUrl })];
  const hub = new DeviceHub({ drivers, logger: logger.child('hub') });
  const server = createHttpServer({ hub, logger: logger.child('http'), publicDir: loadConfig({}).publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const request = async (pathname, options) => {
    const response = await fetch(base + pathname, options);
    const text = await response.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON (a static file): keep the text.
    }
    return { status: response.status, headers: response.headers, body };
  };

  return {
    base,
    dataDir,
    logs,
    get: (pathname) => request(pathname),
    post: (pathname, body = {}) =>
      request(pathname, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      if (ownsDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
