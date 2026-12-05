import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIRST_RETRY_MS, FULL_READ_MS, LAST_RETRY_MS } from '../../src/drivers/hue/hue-cache.js';
import { HueDriver } from '../../src/drivers/hue/hue-driver.js';
import { Logger } from '../../src/logger.js';
import { FakeClock } from '../support/fake-clock.js';
import { lightResources, resourceId } from '../support/fake-hue-resources.js';
import { tick } from '../support/wait.js';

const DESK = resourceId('light', 1);
const listing = () => {
  const { light, device, connectivity } = lightResources(1, { name: 'Desk', on: false });
  return [device, connectivity, light, { id: 'x-1', type: 'motion_area_candidate' }];
};

/**
 * A paired bridge connection whose full reads answer only when the test says so, and whose event
 * streams the test opens, feeds and drops by hand.
 */
function heldBridge() {
  const reads = [];
  const streams = [];
  const puts = [];
  return {
    reads,
    streams,
    puts,
    pairing: { ip: '192.168.1.20', username: 'key', bridgeId: 'x' },
    close() {},
    v2(path, method = 'GET', body) {
      if (path === '' && method === 'GET') return new Promise((resolve) => reads.push(resolve));
      puts.push({ path, body });
      return Promise.resolve([]);
    },
    events(handlers) {
      const stream = { handlers, closed: false };
      streams.push(stream);
      return { close: () => (stream.closed = true) };
    },
  };
}

function newDriver() {
  const clock = new FakeClock();
  const bridge = heldBridge();
  const driver = new HueDriver({ bridge, clock, logger: new Logger({ write() {} }) });
  const seen = [];
  driver.on('device', (device) => seen.push(device));
  return { clock, bridge, driver, seen };
}

const update = (data) => [{ type: 'update', data }];

test('a full read under way when a command went out does not report that light, nor undo it', async () => {
  const { clock, bridge, driver, seen } = newDriver();
  await driver.start();
  bridge.reads.shift()(listing());
  await tick();
  seen.length = 0;

  const reading = driver.read();
  await driver.set([DESK], { on: true });
  // The stream reports the command; the read, asked for before it, still holds the light as off.
  bridge.streams[0].handlers.onEvent(update([{ id: DESK, type: 'light', on: { on: true } }]));
  bridge.reads.shift()(listing());
  await reading;
  assert.deepEqual(
    seen.map((d) => d.state.on),
    [true],
    'only the stream report, never the older read',
  );
  seen.length = 0;
  clock.advance(1);
  const later = driver.read();
  bridge.reads.shift()(listing());
  await later;
  assert.deepEqual(
    seen.map((d) => d.state.on),
    [false],
    'a read asked for after the command is believed',
  );
  await driver.stop();
});

test('stream events are merged and passed on: a changed light, a lost connection, a deleted light', async () => {
  const { bridge, driver, seen } = newDriver();
  const gone = [];
  driver.on('gone', (id) => gone.push(id));
  await driver.start();
  bridge.reads.shift()(listing());
  await tick();
  seen.length = 0;
  const { onEvent } = bridge.streams[0].handlers;

  onEvent(update([{ id: DESK, type: 'light', dimming: { brightness: 30 } }]));
  const connectivity = resourceId('zigbee_connectivity', 1);
  onEvent(update([{ id: connectivity, type: 'zigbee_connectivity', status: 'connectivity_issue' }]));
  onEvent(update([{ id: 'x-1', type: 'motion_area_candidate', anything: true }]));
  onEvent([{ type: 'delete', data: [{ id: DESK, type: 'light' }] }]);
  assert.deepEqual(
    seen.map((d) => [d.state.brightness, d.reachable]),
    [
      [30, true],
      [30, false],
    ],
  );
  assert.deepEqual(gone, [DESK]);
  await driver.stop();
});

test('a dropped stream is opened again after 2 s, then 4, 8... at most a minute apart, and read in full when it is', async () => {
  const { clock, bridge, driver } = newDriver();
  await driver.start();
  bridge.reads.shift()(listing());
  bridge.streams[0].handlers.onOpen();
  const gaps = [];
  for (let i = 0; i < 7; i++) {
    bridge.streams.at(-1).handlers.onClose(new Error('dropped'));
    bridge.reads.splice(0).forEach((answer) => answer(listing()));
    await tick();
    const before = bridge.streams.length;
    let waited = 0;
    while (bridge.streams.length === before) {
      clock.advance(1000);
      waited += 1000;
    }
    gaps.push(waited);
  }
  assert.deepEqual(gaps, [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.deepEqual([FIRST_RETRY_MS, LAST_RETRY_MS], [2000, 60000]);

  bridge.reads.length = 0;
  bridge.streams.at(-1).handlers.onOpen();
  assert.equal(bridge.reads.length, 1, 'what was missed while it was down is read');
  const opened = bridge.streams.length;
  bridge.streams.at(-1).handlers.onClose(new Error('dropped'));
  clock.advance(FIRST_RETRY_MS);
  assert.equal(bridge.streams.length, opened + 1, 'once open, the wait starts at 2 s again');
  await driver.stop();
});

test('the bridge is read in full every five minutes, and stopping leaves no timer and no stream', async () => {
  const { clock, bridge, driver } = newDriver();
  await driver.start();
  bridge.reads.shift()(listing());
  await tick();
  clock.advance(FULL_READ_MS - 1);
  assert.equal(bridge.reads.length, 0);
  clock.advance(1);
  assert.equal(bridge.reads.length, 1);
  bridge.reads.shift()(listing());
  await tick();
  await driver.stop();
  assert.equal(clock.pending, 0);
  assert.ok(bridge.streams.every((stream) => stream.closed));
});

test('commands to different lights start 100 ms apart, and a whole bridge room takes one command', async () => {
  const { clock, bridge, driver } = newDriver();
  const resources = [
    ...listing(),
    ...Object.values(lightResources(2, { name: 'Shelf' })),
    {
      id: resourceId('room', 1),
      type: 'room',
      metadata: { name: 'Study' },
      children: [1, 2].map((n) => ({ rid: resourceId('device', n), rtype: 'device' })),
      services: [{ rid: resourceId('grouped_light', 1), rtype: 'grouped_light' }],
    },
  ];
  await driver.start();
  bridge.reads.shift()(resources);
  await tick();
  const lights = [DESK, resourceId('light', 2)];
  const sending = driver.set(lights, { on: true, gradientStyle: 'blend' });
  assert.equal(bridge.puts.length, 1);
  assert.equal(driver.busy, true);
  clock.advance(100);
  await sending;
  assert.deepEqual(
    bridge.puts.map((p) => p.path),
    lights.map((id) => `/light/${id}`),
    'a gradient style is not something a room command carries',
  );
  bridge.puts.length = 0;
  clock.advance(100);
  await driver.set(lights, { on: false });
  assert.deepEqual(bridge.puts, [
    {
      path: `/grouped_light/${resourceId('grouped_light', 1)}`,
      body: { dynamics: { duration: 200 }, on: { on: false } },
    },
  ]);
  await driver.stop();
});

test('a command to a light the bridge does not list is refused without a request', async () => {
  const { bridge, driver } = newDriver();
  await driver.start();
  bridge.reads.shift()(listing());
  await tick();
  const failures = await driver.set(['3', '..'], { on: true });
  assert.deepEqual(
    failures.map((f) => [f.nativeId, f.error.message]),
    [
      ['3', 'The Hue bridge no longer lists this light'],
      ['..', 'The Hue bridge no longer lists this light'],
    ],
  );
  assert.deepEqual(bridge.puts, []);
  await driver.stop();
});
