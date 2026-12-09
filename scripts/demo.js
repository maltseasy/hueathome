// Runs the app against a fake Hue bridge, a fake Govee lamp and a bulb on a fake Zigbee stick, so
// the page can be tried and developed without touching real lights or the saved pairing.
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
import { buildApp } from '../src/app.js';
import { GoveeDriver } from '../src/drivers/govee/govee-driver.js';
import { BridgeConnection } from '../src/drivers/hue/bridge-connection.js';
import { HueClient } from '../src/drivers/hue/hue-client.js';
import { HueDriver } from '../src/drivers/hue/hue-driver.js';
import { ZigbeeDriver } from '../src/drivers/zigbee/zigbee-driver.js';
import { loadConfig } from '../src/config.js';
import { Logger } from '../src/logger.js';
import { FakeBridge } from '../test/support/fake-bridge.js';
import { FakeLamp } from '../test/support/fake-lamp.js';
import { FakeZigbee } from '../test/support/fake-zigbee.js';

const MODES = ['paired', 'unpaired', 'broken'];
const mode = process.argv[2] ?? 'paired';
if (!MODES.includes(mode)) {
  console.error(`Unknown mode "${mode}". Use one of: ${MODES.join(', ')}`);
  process.exit(1);
}

const colour = (name, on, brightness, xy) => ({ name, on, brightness, mirek: null, xy });
const white = (name, on, brightness, mirek, reachable = true) => ({
  name,
  kind: 'ambiance',
  on,
  brightness,
  mirek,
  reachable,
});
const plug = (name, on) => ({ name, kind: 'plug', on });
const EFFECTS = ['candle', 'fire', 'prism', 'sparkle', 'opal'];

const bridge = new FakeBridge({
  // Nobody can press a fake link button: fail the first pairing attempt, then allow it.
  autoPressAfter: 1,
  lights: {
    1: colour('Desk lamp', true, 80, { x: 0.1691, y: 0.0441 }),
    2: {
      ...colour('Shelf strip', true, 55, { x: 0.2621, y: 0.1128 }),
      archetype: 'hue_lightstrip',
      gradient: {
        points: [
          { x: 0.6402, y: 0.3305 },
          { x: 0.2621, y: 0.1128 },
          { x: 0.1691, y: 0.0441 },
        ],
      },
      effects: EFFECTS,
    },
    3: white('Ceiling', false, 100, 370),
    4: white('Bedside left', true, 35, 450),
    5: white('Bedside right', true, 35, 450),
    6: { ...colour('Reading light', true, 70, { x: 0.5267, y: 0.4133 }), effects: EFFECTS, effect: 'candle' },
    7: white('Pendant', true, 90, 250),
    8: plug('Coffee machine', false),
    9: white('Hallway', true, 50, 300, false),
    10: plug('Fan', true),
    11: { name: 'Landing', kind: 'white', on: true, brightness: 60 },
  },
  rooms: {
    1: { name: 'Office', lights: [1, 2, 3] },
    2: { name: 'Bedroom', lights: [4, 5, 6] },
    3: { name: 'Kitchen', lights: [7, 8] },
    4: { name: 'Hallway', lights: [9, 11] },
    5: { name: 'Garage', lights: [] },
  },
  zones: {
    1: { name: 'Upstairs', lights: [4, 5, 6] },
    2: { name: 'Evening lights', lights: [1, 2, 4, 5] },
  },
});
// Something for "Add a light" to find.
bridge.unpairedLights = { 12: white('New bulb', true, 100, 366) };
await bridge.start();
// A Govee floor lamp on localhost, already found, so its tile and parts show at once. The driver
// is pointed at it alone: the demo never scans the real network.
const lamp = new FakeLamp();
lamp.state.onOff = 1;
await lamp.start();
const govee = { lamps: [{ device: lamp.device, sku: lamp.sku, ip: '127.0.0.1' }] };
const stick = new FakeZigbee();
stick.add('0x0011223344556677');

const config = loadConfig({ ...process.env, PORT: process.env.PORT || '8788', HOST: '127.0.0.1' });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-demo-'));
// The folder is only for this run: take it away however the demo ends, a failed start included.
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }));
const logger = new Logger({ level: config.logLevel });

const pairing = { username: bridge.username, bridgeId: bridge.bridgeId };
const saved = { paired: { ip: bridge.address, ...pairing }, broken: { ip: '127.0.0.1:1', ...pairing } }[mode];
fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue: saved, govee }), { mode: 0o600 });

const app = buildApp({
  config: { ...config, dataDir },
  logger,
  drivers: ({ settings, clock, logger: log }) => {
    const hueLogger = log.child('hue');
    // node:http, because the fake bridge speaks plain HTTP.
    const client = new HueClient({ transport: http });
    const hueBridge = new BridgeConnection({ store: settings, logger: hueLogger, client });
    return [
      new HueDriver({ bridge: hueBridge, logger: hueLogger, clock }),
      new GoveeDriver({ settings, clock, logger: log.child('govee'), ports: lamp.ports }),
      new ZigbeeDriver({
        settings,
        clock,
        logger: log.child('zigbee'),
        portPath: '/dev/cu.fake',
        folder: path.join(dataDir, 'zigbee'),
        openStack: stick.open,
        // A fake stick runs on any Node version.
        nodeVersion: '24.0.0',
      }),
    ];
  },
});

try {
  await app.start();
} catch (err) {
  const reason = err.code === 'EADDRINUSE' ? `port ${config.port} is already in use` : err.message;
  logger.error('Could not start', { reason });
  process.exit(1);
}
// The address to type into the pairing card in the unpaired demo.
logger.info('Demo is running against a fake bridge', {
  mode,
  url: `http://localhost:${config.port}`,
  bridge: bridge.address,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(0));
}
