// The Zigbee driver against the real converters' definition of the bulb in use, with a stick that is not there.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zigbeeDriver } from '../src/drivers/zigbee.js';
import { until } from './fakes.js';

const CLUSTERS = ['genBasic', 'genOnOff', 'genLevelCtrl', 'lightingColorCtrl'];
const BULB = '0x0011223344556677';

/** The converters only talk to something whose class is called Endpoint. It keeps the commands it is sent. */
class Endpoint {
  ID = 1;
  meta = {};
  sent = [];
  reads = [];
  fails = false;
  constructor(device) {
    this.getDevice = () => device;
  }
  supportsInputCluster = (cluster) => CLUSTERS.includes(cluster);
  getInputClusters = () => CLUSTERS.map((name) => ({ name }));
  getClusterAttributeValue() {}
  saveClusterAttributeKeyValue() {}
  save() {}
  async command(cluster, command, { level, colortemp, colorx, colory, hue, saturation, transtime }) {
    if (this.fails) throw new Error('no answer');
    const values = Object.entries({ level, colortemp, colorx, colory, hue, saturation, transtime });
    this.sent.push([cluster, command, Object.fromEntries(values.filter(([, value]) => value !== undefined))]);
  }
  async read(cluster) {
    if (this.fails) throw new Error('no answer');
    this.reads.push(cluster);
    return {};
  }
}

/** A device as herdsman presents one: Third Reality's ZL1 bulb unless another model or maker is named. */
function zl1(modelID = '3RCB01057Z', manufacturerName = 'Third Reality, Inc') {
  const device = { ieeeAddr: BULB, type: 'Router', modelID, manufacturerName };
  Object.assign(device, { powerSource: 'Mains (single phase)', meta: {}, customClusters: {} });
  const endpoint = new Endpoint(device);
  const more = { interviewState: 'SUCCESSFUL', endpoints: [endpoint], getEndpoint: () => endpoint, endpoint };
  return Object.assign(device, more, { sent: endpoint.sent });
}

/** The driver started on a stick that holds one bulb; `seen` is the bulb's latest report. */
async function started(t, modelID, { fails = false, pingMs, maker } = {}) {
  const bulb = zl1(modelID, maker);
  bulb.endpoint.fails = fails;
  let stick;
  class Controller extends EventEmitter {
    constructor() {
      super();
      stick = this;
    }
    adapter = { stop: async () => {} };
    start = async () => 'resumed';
    stop = async () => {};
    getDevicesIterator = () => [bulb];
    getDevicesByType = () => [];
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-zigbee-'));
  const logged = [];
  const log = {
    info() {},
    debug: (...args) => process.env.SHOW && process.stderr.write(JSON.stringify(args) + '\n'),
    warn: (...args) => logged.push(JSON.stringify(args)),
    error() {},
  };
  const config = {};
  const driver = zigbeeDriver({
    config,
    save: async () => {},
    log,
    port: folder,
    folder,
    Controller,
    graceMs: 0,
    pingMs,
  });
  const seen = {};
  await driver.start(
    (sightings) => Object.assign(seen, sightings[0]),
    () => {},
  );
  t.after(() => (driver.stop(), fs.rmSync(folder, { recursive: true, force: true })));
  while (driver.status().status !== 'ok' || !seen.nativeId)
    await new Promise((resolve) => setTimeout(resolve, 10));
  return { bulb, driver, seen, config, logged, stick };
}

test('the ZL1 is a colour bulb with its own white range, known by its hardware address', async (t) => {
  const { seen, config, driver } = await started(t);
  assert.deepEqual(seen.capabilities, {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
    kelvin: { type: 'number', min: 2203, max: 7042, unit: 'K' },
    color: { type: 'color' },
  });
  assert.deepEqual([seen.address, seen.kind, seen.reachable], ['zigbee:0011223344556677', 'light', true]);
  assert.deepEqual([config.zigbee.networkKey.length, config.zigbee.channelList], [16, [20]]);
  assert.deepEqual(driver.status().actions, [{ name: 'join', label: 'Add a device' }]);
});

test('each change is the Zigbee command it should be', async (t) => {
  const { bulb, driver, seen } = await started(t);
  const sent = async (change) => {
    bulb.sent.length = 0;
    await driver.set(BULB, change);
    return [...bulb.sent];
  };
  assert.deepEqual(await sent({ on: true }), [['genOnOff', 'on', {}]]);
  assert.deepEqual(await sent({ on: false }), [['genOnOff', 'off', {}]]);
  // A brightness alone must not switch the bulb on.
  assert.deepEqual(await sent({ brightness: 50 }), [
    ['genLevelCtrl', 'moveToLevel', { level: 127, transtime: 2 }],
  ]);
  assert.deepEqual(await sent({ on: true, brightness: 50, transitionMs: 1000 }), [
    ['genLevelCtrl', 'moveToLevelWithOnOff', { level: 127, transtime: 10 }],
  ]);
  assert.deepEqual(await sent({ kelvin: 2700, transitionMs: 0 }), [
    ['lightingColorCtrl', 'moveToColorTemp', { colortemp: 370, transtime: 0 }],
  ]);
  assert.deepEqual([seen.state.on, seen.state.brightness, seen.state.kelvin], [true, 50, 2703]); // 370 mireds
  const [[cluster, command, payload], ...more] = await sent({ color: '#ff0000' });
  assert.deepEqual([cluster, command, more], ['lightingColorCtrl', 'moveToColor', []]);
  assert.ok(payload.colorx > 40000 && payload.colory < 25000, JSON.stringify(payload));
  assert.equal(seen.state.kelvin, null);
});

test('a bulb that takes colour as hue and saturation is sent it that way, and shows what it reports', async (t) => {
  const { bulb, driver, seen, stick } = await started(t, 'TS0505B', { maker: '_TZ3210_ffuna0nr' });
  assert.deepEqual(seen.capabilities.color, { type: 'color' });
  const data = { colorMode: 0, currentHue: 0, currentSaturation: 254 };
  const report = { device: bulb, endpoint: bulb.endpoint, cluster: 'lightingColorCtrl', data };
  stick.emit('message', { ...report, type: 'attributeReport' });
  assert.equal(seen.state.color, '#ff0000');
  bulb.sent.length = 0;
  await driver.set(BULB, { color: '#0000ff', transitionMs: 0 });
  assert.deepEqual(bulb.sent, [
    ['lightingColorCtrl', 'moveToHueAndSaturation', { hue: 169, saturation: 254, transtime: 0 }],
  ]);
  assert.equal(seen.state.color, '#0000ff');
});

test('a bulb that twice does not answer reads unreachable, and reachable when it answers again', async (t) => {
  const { bulb, driver, seen } = await started(t);
  bulb.endpoint.fails = true;
  await assert.rejects(driver.set(BULB, { on: true }), { code: 'device_unreachable' });
  assert.equal(seen.reachable, true, 'one lost answer is radio noise');
  await assert.rejects(driver.set(BULB, { on: true }), /did not answer/);
  assert.equal(seen.reachable, false);
  bulb.endpoint.fails = false;
  await driver.set(BULB, { on: true });
  assert.equal(seen.reachable, true);
});

test('a bulb that has not answered since the stick started reads unreachable, and is asked again for all it shows', async (t) => {
  const { bulb, seen } = await started(t, undefined, { fails: true, pingMs: 20 });
  assert.equal(seen.reachable, false);
  bulb.endpoint.fails = false;
  await until(
    () =>
      ['genOnOff', 'genLevelCtrl', 'lightingColorCtrl'].every((each) => bulb.endpoint.reads.includes(each)),
    500,
  );
  await until(() => seen.reachable, 500);
});

test('a button press and the removal of a device the stick has lost end nothing', async (t) => {
  const { bulb, driver, stick } = await started(t, 'TRADFRI on/off switch');
  const meta = { zclTransactionSequenceNumber: 1 };
  stick.emit('message', {
    device: bulb,
    endpoint: bulb.endpoint,
    cluster: 'genOnOff',
    type: 'commandOn',
    data: {},
    meta,
  });
  await driver.remove('0x0000000000000000');
});

test('the network key never reaches the log', async (t) => {
  const { config, logged } = await started(t);
  const { logger } = await import('zigbee-herdsman/dist/utils/logger.js');
  logger.warning(
    `Key is ${Buffer.from(config.zigbee.networkKey).toString('hex')} or ${config.zigbee.networkKey.join(',')}`,
  );
  assert.equal(logged.at(-1), '["Key is HIDDEN or HIDDEN"]');
});

test('the presence sensor reports whether someone is there, beside its night light', async (t) => {
  const { bulb, driver, seen, stick } = await started(t, '3RPL01084Z');
  assert.deepEqual(seen.capabilities.occupied, { type: 'boolean', access: 'r' });
  assert.deepEqual([seen.kind, seen.capabilities.on], ['sensor', { type: 'boolean' }]);
  // Asked at the start: after a restart the first change is then known to be a change.
  await until(() => bulb.endpoint.reads.includes('msOccupancySensing'));
  const report = (occupancy) =>
    stick.emit('message', {
      device: bulb,
      endpoint: bulb.endpoint,
      cluster: 'msOccupancySensing',
      type: 'attributeReport',
      data: { occupancy },
    });
  report(1);
  assert.equal(seen.state.occupied, true);
  report(0);
  assert.equal(seen.state.occupied, false);
  await driver.set(BULB, { on: true }); // a command to its night light does not hide what it senses next
  report(1);
  assert.equal(seen.state.occupied, true);
});
