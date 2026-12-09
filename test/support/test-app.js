import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { GoveeDriver } from '../../src/drivers/govee/govee-driver.js';
import { BridgeConnection } from '../../src/drivers/hue/bridge-connection.js';
import { HueClient } from '../../src/drivers/hue/hue-client.js';
import { HueDriver } from '../../src/drivers/hue/hue-driver.js';
import { ZigbeeDriver } from '../../src/drivers/zigbee/zigbee-driver.js';
import { Logger } from '../../src/logger.js';

export const API = '/api/v1';

/** Ids in the order they are minted, so tests and docs can name them: 000000000001, 000000000002... */
export function counterIds() {
  let next = 0;
  return () => (++next).toString(16).padStart(12, '0');
}

/**
 * Starts the real app, as buildApp wires it, on a random local port with a throwaway data folder.
 * Log lines are collected in `logs` instead of being printed.
 *
 * @param {object} [options]
 * @param {string} [options.dataDir] reuse a folder, e.g. to simulate a restart
 * @param {string[]} [options.ca] talk to bridges over verified HTTPS, trusting these roots,
 *   instead of over the plain HTTP the fake bridge speaks by default
 * @param {() => string} [options.newId] defaults to counterIds()
 * @param {boolean} [options.waitForBridge] wait for the first read of the bridge before returning
 * @param {import('./fake-clock.js').FakeClock} [options.clock] the real clock unless given
 * @param {import('./fake-lamp.js').FakeLamp} [options.lamp] adds the Govee driver, talking to this lamp
 * @param {import('./fake-zigbee.js').FakeZigbee} [options.zigbee] adds the Zigbee driver, on this stick
 * @param {string} [options.nodeVersion] the Node version the Zigbee driver takes itself to run on
 */
export async function startTestApp({
  dataDir,
  ca,
  newId = counterIds(),
  waitForBridge = true,
  clock,
  lamp,
  zigbee,
  nodeVersion = '24.0.0',
} = {}) {
  const ownsDataDir = !dataDir;
  dataDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  const logs = [];
  // Requests to the bridge that have not been answered yet, the event stream aside: settle() waits for them.
  let inFlight = 0;
  const counted = {
    ...http,
    request(options, callback) {
      const req = http.request(options, callback);
      if (!String(options.path).startsWith('/eventstream')) {
        inFlight++;
        req.once('close', () => inFlight--);
      }
      return req;
    },
  };
  const logger = new Logger({ level: 'debug', write: (line) => logs.push(line) });
  let hue;
  let govee;
  const app = buildApp({
    config: { ...loadConfig({}), port: 0, host: '127.0.0.1', dataDir },
    logger,
    newId,
    clock,
    interfaces: {},
    drivers: ({ settings, clock, logger: log }) => {
      const client = ca ? new HueClient({ ca }) : new HueClient({ transport: counted });
      const hueLogger = log.child('hue');
      const bridge = new BridgeConnection({ store: settings, logger: hueLogger, client });
      hue = new HueDriver({ bridge, logger: hueLogger, clock });
      const list = [hue];
      if (lamp) {
        govee = new GoveeDriver({ settings, clock, logger: log.child('govee'), ports: lamp.ports });
        list.push(govee);
      }
      if (zigbee) {
        const folder = path.join(dataDir, 'zigbee');
        const deps = { settings, clock, logger: log.child('zigbee'), folder, nodeVersion };
        list.push(new ZigbeeDriver({ ...deps, portPath: '/dev/cu.fake', openStack: zigbee.open }));
      }
      return list;
    },
  });
  await app.start();
  if (waitForBridge) await hue.read();
  const base = app.url;

  const request = async (pathname, options) => {
    const response = await fetch(base + pathname, options);
    return { status: response.status, headers: response.headers, body: parse(await response.text()) };
  };
  const withBody =
    (method) =>
    (pathname, body = {}) =>
      request(pathname, {
        method,
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });

  return {
    app,
    /** The Govee driver, when started with a lamp. */
    govee,
    base,
    dataDir,
    logs,
    get: (pathname) => request(pathname),
    post: withBody('POST'),
    patch: withBody('PATCH'),
    delete: (pathname) => request(pathname, { method: 'DELETE' }),
    /** The snapshot, as GET /api/v1/state answers it. */
    state: async () => (await request(`${API}/state`)).body,
    /** Reads the bridge in full now, as it does at start and every five minutes. */
    sync: () => hue.read(),
    /**
     * Waits until no request to the bridge is in flight, then one more turn of the event loop, so
     * what was sent has been answered and folded in. For tests that move a FakeClock by hand.
     */
    async settle() {
      const deadline = Date.now() + 2000;
      await new Promise((resolve) => setImmediate(resolve));
      while (inFlight > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 1));
      await new Promise((resolve) => setImmediate(resolve));
    },
    /** Writes data files now, so a test can read them. */
    flush: () => app.flush(),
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
      await app.stop();
      if (ownsDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function parse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    // Not JSON (a static file, or no body at all): keep the text.
    return raw;
  }
}
