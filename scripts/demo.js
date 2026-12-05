// Runs the app against a fake Hue bridge, so the page can be tried and
// developed without touching real lights or the saved pairing.
//
//   npm run demo               a paired home with a mix of lights
//   npm run demo -- unpaired   the first-run pairing screen (first Pair attempt fails, second works)
//   npm run demo -- broken     paired, but the bridge is unreachable
//
// PORT works as usual (default 8788, so it can run next to the real server).

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/config-store.js';
import { DeviceHub } from '../src/device-hub.js';
import { BridgeConnection } from '../src/drivers/hue/bridge-connection.js';
import { HueClient } from '../src/drivers/hue/hue-client.js';
import { HueDriver } from '../src/drivers/hue/hue-driver.js';
import { loadConfig } from '../src/config.js';
import { createHttpServer } from '../src/http-server.js';
import { Logger } from '../src/logger.js';
import { FakeBridge } from '../test/support/fake-bridge.js';

const MODES = ['paired', 'unpaired', 'broken'];
const mode = process.argv[2] ?? 'paired';
if (!MODES.includes(mode)) {
  console.error(`Unknown mode "${mode}". Use one of: ${MODES.join(', ')}`);
  process.exit(1);
}

const colour = (name, on, bri, hue, sat) => ({
  name,
  state: { on, bri, hue, sat, xy: [0.4, 0.4], ct: 300, colormode: 'hs', reachable: true },
});
const white = (name, on, bri, ct, reachable = true) => ({
  name,
  state: { on, bri, ct, colormode: 'ct', reachable },
});
const plug = (name, on) => ({ name, state: { on, reachable: true } });

const bridge = new FakeBridge({
  // Nobody can press a fake link button: fail the first pairing attempt, then allow it.
  autoPressAfter: 1,
  lights: {
    1: colour('Desk lamp', true, 200, 46000, 200),
    2: colour('Shelf strip', true, 140, 56000, 220),
    3: white('Ceiling', false, 254, 370),
    4: white('Bedside left', true, 90, 450),
    5: white('Bedside right', true, 90, 450),
    6: colour('Reading light', false, 180, 8000, 140),
    7: white('Pendant', true, 230, 250),
    8: plug('Coffee machine', false),
    9: white('Hallway', true, 127, 300, false),
    10: plug('Fan', true),
  },
  groups: {
    1: { name: 'Office', type: 'Room', lights: ['1', '2', '3'], action: { on: true, bri: 200, ct: 300 } },
    2: { name: 'Bedroom', type: 'Room', lights: ['4', '5', '6'], action: { on: true, bri: 90, ct: 450 } },
    3: { name: 'Kitchen', type: 'Room', lights: ['7', '8'], action: { on: true, bri: 230, ct: 250 } },
    4: { name: 'Upstairs', type: 'Zone', lights: ['4', '5', '6'], action: { on: true, bri: 90 } },
    5: { name: 'Evening lights', type: 'Zone', lights: ['1', '2', '4', '5'], action: { on: true, bri: 120 } },
  },
});
// Something for "Add a light" to find.
bridge.unpairedLights = { 11: white('New bulb', true, 254, 366) };
await bridge.start();

const config = loadConfig({ ...process.env, PORT: process.env.PORT || '8788' });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-demo-'));
// The folder is only for this run: take it away however the demo ends, a failed start included.
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }));
const logger = new Logger({ level: config.logLevel });
const store = new ConfigStore(dataDir);

const pairing = { username: bridge.username, bridgeId: bridge.bridgeId };
if (mode === 'paired') store.set('hue', { ip: bridge.address, ...pairing });
if (mode === 'broken') store.set('hue', { ip: '127.0.0.1:1', ...pairing });

// node:http, because the fake bridge speaks plain HTTP.
const client = new HueClient({ transport: http });
const hueLogger = logger.child('hue');
const hueBridge = new BridgeConnection({ store, logger: hueLogger, client });
const driver = new HueDriver({ bridge: hueBridge, logger: hueLogger });
const hub = new DeviceHub({ drivers: [driver], logger: logger.child('hub') });
const server = createHttpServer({ hub, logger: logger.child('http'), publicDir: config.publicDir });

server.on('error', (err) => {
  const reason = err.code === 'EADDRINUSE' ? `port ${config.port} is already in use` : err.message;
  logger.error('Could not start', { reason });
  process.exit(1);
});

server.listen(config.port, '127.0.0.1', () => {
  // The address to type into the pairing card in the unpaired demo.
  logger.info('Demo is running against a fake bridge', {
    mode,
    url: `http://localhost:${config.port}`,
    bridge: bridge.address,
  });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(0));
}
