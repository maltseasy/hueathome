import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { loadConfig } from '../../src/config.js';
import { ConfigStore } from '../../src/config-store.js';
import { DeviceHub } from '../../src/device-hub.js';
import { BridgeConnection } from '../../src/drivers/hue/bridge-connection.js';
import { HueClient } from '../../src/drivers/hue/hue-client.js';
import { HueDriver } from '../../src/drivers/hue/hue-driver.js';
import { createHttpServer } from '../../src/http-server.js';
import { Logger } from '../../src/logger.js';

/**
 * Starts the real app on a random local port with a throwaway data folder.
 * Log lines are collected in `logs` instead of being printed.
 *
 * @param {object} [options]
 * @param {string} [options.dataDir] reuse a folder, e.g. to simulate a restart
 * @param {string[]} [options.ca] talk to bridges over verified HTTPS, trusting these roots,
 *   instead of over the plain HTTP the fake bridge speaks by default
 */
export async function startTestApp({ dataDir, ca } = {}) {
  const ownsDataDir = !dataDir;
  dataDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  const logs = [];
  const logger = new Logger({ level: 'debug', write: (line) => logs.push(line) });

  const store = new ConfigStore(dataDir);
  const client = ca ? new HueClient({ ca }) : new HueClient({ transport: http });
  const hueLogger = logger.child('hue');
  const hueBridge = new BridgeConnection({ store, logger: hueLogger, client });
  const drivers = [new HueDriver({ bridge: hueBridge, logger: hueLogger })];
  const hub = new DeviceHub({ drivers, logger: logger.child('hub') });
  const server = createHttpServer({ hub, logger: logger.child('http'), publicDir: loadConfig({}).publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const request = async (pathname, options) => {
    const response = await fetch(base + pathname, options);
    return { status: response.status, headers: response.headers, body: parse(await response.text()) };
  };

  return {
    base,
    dataDir,
    logs,
    get: (pathname) => request(pathname),
    post: (pathname, body = {}) =>
      request(pathname, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    /**
     * Sends a request exactly as given, which fetch cannot do: any Host or Origin header, and a
     * body handed over piece by piece (pass an iterable of pieces).
     */
    async send(method, pathname, { headers = {}, body = [] } = {}) {
      const req = http.request(base + pathname, { method, headers });
      Readable.from(body).pipe(req);
      const [res] = await once(req, 'response');
      return { status: res.statusCode, headers: res.headers, body: parse(await text(res)) };
    },
    async stop() {
      client.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      if (ownsDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function parse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    // Not JSON (a static file): keep the text.
    return raw;
  }
}
