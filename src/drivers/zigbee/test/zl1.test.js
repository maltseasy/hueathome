// The real Zigbee packages, held to what the driver relies on: run by `npm run check:zigbee`. No
// stick is opened; a bulb is a hand-made endpoint that writes down what it is sent.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import converters from 'zigbee-herdsman-converters';
import { systemClock } from '../../../clock.js';
import { Logger } from '../../../logger.js';
import { libraryLogger, openStack } from '../stack.js';
import { ZigbeeDevice } from '../zigbee-device.js';
import { networkFiles } from '../zigbee-network.js';

const quiet = () => {};
converters.setLogger({ debug: quiet, info: quiet, warning: quiet, error: quiet });

const CLUSTERS = ['genBasic', 'genOnOff', 'genLevelCtrl', 'lightingColorCtrl'];

/** The converters tell an endpoint from a group by the name of its class. */
class Endpoint {
  ID = 1;
  meta = {};
  sent = [];
  constructor(device) {
    this.device = device;
  }
  getDevice() {
    return this.device;
  }
  supportsInputCluster(cluster) {
    return CLUSTERS.includes(cluster);
  }
  getInputClusters() {
    return CLUSTERS.map((name) => ({ name }));
  }
  getClusterAttributeValue() {}
  saveClusterAttributeKeyValue() {}
  save() {}
  async command(cluster, command, payload) {
    this.sent.push([cluster, command, payload]);
  }
  async read(cluster, attributes) {
    this.sent.push([cluster, 'read', attributes]);
    return {};
  }
}

async function zl1() {
  const device = {
    ieeeAddr: '0x0011223344556677',
    type: 'Router',
    modelID: '3RCB01057Z',
    manufacturerName: 'Third Reality, Inc',
    powerSource: 'Mains (single phase)',
    meta: {},
    customClusters: {},
    interviewState: 'SUCCESSFUL',
    getEndpoint: () => device.endpoints[0],
  };
  const endpoint = new Endpoint(device);
  device.endpoints = [endpoint];
  const definition = await converters.findByDevice(device);
  return { endpoint, bulb: new ZigbeeDevice({ device, definition, clock: systemClock }) };
}

/** What a Change puts on the air. */
async function sent(change) {
  const { endpoint, bulb } = await zl1();
  await bulb.send(change);
  return endpoint.sent.map(([cluster, command, payload]) => {
    const { level, colortemp, colorx, colory, transtime } = payload;
    const values = Object.entries({ level, colortemp, colorx, colory, transtime });
    return [cluster, command, Object.fromEntries(values.filter(([, value]) => value !== undefined))];
  });
}

test('the Third Reality ZL1 is a colour bulb with its own white range, and its extras are dropped', async () => {
  const { bulb } = await zl1();
  const { kind, capabilities, dropped } = bulb.about;
  assert.equal(kind, 'light');
  assert.deepEqual(capabilities, {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
    kelvin: { type: 'number', min: 2203, max: 7042, unit: 'K' },
    color: { type: 'color' },
  });
  for (const name of ['effect', 'power_on_behavior', 'color_temp_startup', 'start_bind']) {
    assert.ok(dropped.includes(name), `${name} in ${dropped}`);
  }
  assert.equal(bulb.sighting(true).address, 'zigbee:0011223344556677');
});

test('each Change is the Zigbee command it should be', async () => {
  assert.deepEqual(await sent({ on: true }), [['genOnOff', 'on', {}]]);
  assert.deepEqual(await sent({ on: false }), [['genOnOff', 'off', {}]]);
  assert.deepEqual(
    await sent({ brightness: 50 }),
    [['genLevelCtrl', 'moveToLevel', { level: 127, transtime: 2 }]],
    'a brightness alone does not switch the bulb on',
  );
  assert.deepEqual(await sent({ on: true, brightness: 50, transitionMs: 1000 }), [
    ['genLevelCtrl', 'moveToLevelWithOnOff', { level: 127, transtime: 10 }],
  ]);
  assert.deepEqual(await sent({ kelvin: 2700, transitionMs: 0 }), [
    ['lightingColorCtrl', 'moveToColorTemp', { colortemp: 370, transtime: 0 }],
  ]);
  const [[cluster, command, payload], ...more] = await sent({ color: '#ff0000' });
  assert.deepEqual([cluster, command, payload.transtime, more], ['lightingColorCtrl', 'moveToColor', 2, []]);
  assert.ok(payload.colorx > 40000 && payload.colory < 25000, JSON.stringify(payload));
});

test('brightness and white together are two commands, and the state shows both', async () => {
  const { endpoint, bulb } = await zl1();
  await bulb.send({ on: true, brightness: 100, kelvin: 4000 });
  assert.deepEqual(
    endpoint.sent.map(([, command]) => command),
    ['moveToLevelWithOnOff', 'moveToColorTemp'],
  );
  const { state } = bulb.sighting(true);
  assert.deepEqual([state.on, state.brightness, state.kelvin], [true, 100, 4000]);
  await bulb.send({ color: '#00ff00' });
  assert.equal(bulb.sighting(true).state.kelvin, null);
});

test('all of its state is read in three reads, and what it answers is taken in', async () => {
  const { endpoint, bulb } = await zl1();
  for (const key of bulb.keys) await bulb.read(key);
  assert.deepEqual(
    endpoint.sent.map(([cluster, command]) => [cluster, command]),
    ['genOnOff', 'genLevelCtrl', 'lightingColorCtrl'].map((cluster) => [cluster, 'read']),
  );
  const answer = (cluster, data) =>
    bulb.take({ type: 'readResponse', cluster, data, endpoint, device: endpoint.device, meta: {} });
  assert.ok(answer('genOnOff', { onOff: 1 }));
  assert.ok(answer('genLevelCtrl', { currentLevel: 127 }));
  assert.ok(
    answer('lightingColorCtrl', { colorMode: 2, colorTemperature: 370, currentX: 30000, currentY: 26000 }),
  );
  const { state } = bulb.sighting(true);
  assert.deepEqual([state.on, state.brightness, state.kelvin], [true, 50, 2703]);
});

test('the stack is built with the network it is given, fails plainly without a stick, and closes', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const network = {
    panID: 4660,
    extendedPanID: [1, 2, 3, 4, 5, 6, 7, 8],
    networkKey: Array.from({ length: 16 }, (_, i) => i + 1),
    channelList: [20],
  };
  const logger = new Logger({ level: 'silent' });
  for (let start = 0; start < 2; start++) {
    const portPath = path.join(folder, 'no-stick');
    const stack = openStack({ portPath, network, files: networkFiles(folder), logger });
    await assert.rejects(stack.start(), /There is no serial port/);
    await stack.close();
  }
});

test('the libraries’ chatter is debug, their frames are dropped and the network key never shows', () => {
  const lines = [];
  const record = (level) => (text) => lines.push(`${level} ${text}`);
  const key = Array.from({ length: 16 }, (_, i) => i + 100);
  const log = libraryLogger({ debug: record('debug'), warn: record('warn') }, key);
  log.debug('a frame');
  log.info(() => 'started');
  log.error(`bad key ${key} or ${Buffer.from(key).toString('hex').toUpperCase()}`);
  assert.deepEqual(lines, ['debug started', 'warn bad key HIDDEN or HIDDEN']);
});
