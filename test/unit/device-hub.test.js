import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DeviceHub, STARTUP_WAIT_MS } from '../../src/device-hub.js';
import { JsonFile } from '../../src/json-file.js';
import { Logger } from '../../src/logger.js';
import { Store } from '../../src/store.js';
import { FakeClock } from '../support/fake-clock.js';
import { FakeDriver, sighting } from '../support/fake-driver.js';
import { counterIds } from '../support/test-app.js';

/** A hub over fake drivers and a throwaway home.json; `logs` collects its log lines. */
async function startHub(t, { drivers, devices } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-hub-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = new FakeClock();
  drivers ??= [new FakeDriver({ clock })];
  const store = new Store({ file: new JsonFile({ file: path.join(dir, 'home.json'), clock }) });
  if (devices) store.devices = devices;
  const logs = [];
  const hub = new DeviceHub({
    drivers,
    store,
    clock,
    newId: counterIds(),
    logger: new Logger({ write: (line) => logs.push(line) }),
  });
  const changes = [];
  hub.on('change', (change) => changes.push(change));
  await hub.start();
  return { hub, store, clock, drivers, logs, changes };
}

test("a device is given an id and its own name at first sight; the name is the server's after that", async (t) => {
  const { hub, drivers } = await startHub(t);
  drivers[0].report(sighting('1', { name: 'Desk' }));
  hub.rename('000000000001', 'Reading lamp');
  drivers[0].report(sighting('1', { name: 'Desk' }));
  assert.deepEqual(
    hub.devices().map((d) => [d.id, d.name, d.reachable]),
    [['000000000001', 'Reading lamp', true]],
  );
});

test('a report that changes nothing is not passed on', async (t) => {
  const { drivers, changes } = await startHub(t);
  drivers[0].report(sighting('1'));
  drivers[0].report(sighting('1'));
  assert.equal(changes.filter((c) => c.type === 'devices').length, 1);
  drivers[0].report(sighting('1', { state: { on: false, brightness: 50 } }));
  assert.equal(changes.filter((c) => c.type === 'devices').length, 2);
});

test('a light with a new native id but the same address keeps its id, name and place', async (t) => {
  const { hub, drivers } = await startHub(t);
  drivers[0].report(sighting('1'));
  hub.rename('000000000001', 'Desk');
  drivers[0].report(sighting('7', { address: sighting('1').address }));
  assert.deepEqual(
    hub.devices().map((d) => [d.id, d.name]),
    [['000000000001', 'Desk']],
  );
});

test('a light moved to another integration is re-linked only once the old one no longer reaches it', async (t) => {
  const clock = new FakeClock();
  const bridge = new FakeDriver({ id: 'hue', clock });
  const stick = new FakeDriver({ id: 'zigbee', clock });
  const { hub, logs } = await startHub(t, { drivers: [bridge, stick] });
  bridge.report(sighting('1'));
  hub.rename('000000000001', 'Desk');

  // The bridge still reaches it: the stick's sighting waits.
  stick.report(sighting('0x01', { address: sighting('1').address }));
  assert.deepEqual(
    hub.devices().map((d) => [d.id, d.integration]),
    [['000000000001', 'hue']],
  );
  // The bridge reports it unreachable: the waiting sighting takes it over.
  bridge.report(sighting('1', { reachable: false }));
  assert.deepEqual(
    hub.devices().map((d) => [d.id, d.name, d.integration, d.reachable]),
    [['000000000001', 'Desk', 'zigbee', true]],
  );
  assert.equal(logs.filter((line) => /INFO .*Device moved to another integration/.test(line)).length, 1);
  // The bridge goes on listing it, unreachable: it stays with the stick.
  bridge.report(sighting('1', { reachable: false }));
  assert.equal(hub.devices()[0].integration, 'zigbee');
});

test('a light the integration stops listing, or one whose integration is away, is kept as unreachable', async (t) => {
  const { hub, drivers } = await startHub(t);
  drivers[0].report(sighting('1'), sighting('2'));
  drivers[0].emit('gone', '1');
  assert.deepEqual(
    hub.devices().map((d) => d.reachable),
    [false, true],
  );
  drivers[0].setStatus('unreachable', 'The bridge is away');
  assert.deepEqual(
    hub.devices().map((d) => d.reachable),
    [false, false],
  );
  assert.equal(hub.devices()[1].state.on, true, 'its last known state is kept');
});

test('set hands a driver every device sharing a Change in one call, and folds each success in', async (t) => {
  const { hub, drivers } = await startHub(t);
  drivers[0].report(sighting('1'), sighting('2'), sighting('3'));
  drivers[0].failing.add('2');
  const results = await hub.set([
    { device: '000000000001', change: { brightness: 80 } },
    { device: '000000000002', change: { brightness: 80 } },
    { device: '000000000003', change: { on: false } },
  ]);
  assert.deepEqual(drivers[0].calls, [
    { nativeIds: ['1', '2'], change: { brightness: 80 } },
    { nativeIds: ['3'], change: { on: false } },
  ]);
  assert.deepEqual(
    results.map((r) => [r.device, r.error?.code]),
    [
      ['000000000001', undefined],
      ['000000000002', 'device_unreachable'],
      ['000000000003', undefined],
    ],
  );
  assert.deepEqual(
    hub.devices().map((d) => d.state),
    [
      { on: true, brightness: 80 },
      { on: true, brightness: 50 },
      { on: false, brightness: 50 },
    ],
  );
});

test('a driver whose set throws fails each of its devices, not the others', async (t) => {
  const clock = new FakeClock();
  const broken = new FakeDriver({ id: 'broken', clock });
  broken.set = async () => {
    throw new TypeError('bug');
  };
  const fine = new FakeDriver({ id: 'fine', clock });
  const { hub } = await startHub(t, { drivers: [broken, fine] });
  broken.report(sighting('1'));
  fine.report(sighting('2'));
  const results = await hub.set(hub.devices().map((d) => ({ device: d.id, change: { on: false } })));
  assert.deepEqual(
    results.map((r) => r.error?.message),
    ['bug', undefined],
  );
});

test('ready waits for integrations with stored devices to report, or to say they are away', async (t) => {
  const stored = {
    id: 'a',
    name: 'A',
    kind: 'light',
    integration: 'fake',
    nativeId: '1',
    address: null,
    parent: null,
    capabilities: {},
  };
  const { hub, drivers } = await startHub(t, { devices: [stored] });
  let ready = false;
  hub.ready().then(() => (ready = true));
  await Promise.resolve();
  assert.equal(ready, false);
  drivers[0].report(sighting('1'));
  await hub.ready();
  assert.equal(hub.device('a').state.on, true, 'the stored device was matched, not added again');
  assert.equal(hub.devices().length, 1);

  const away = await startHub(t, { devices: [stored] });
  away.drivers[0].setStatus('unreachable', 'away');
  await away.hub.ready();
});

test('ready gives up waiting after the start-up wait', async (t) => {
  const stored = {
    id: 'a',
    name: 'A',
    kind: 'light',
    integration: 'fake',
    nativeId: '1',
    address: null,
    parent: null,
    capabilities: {},
  };
  const { hub, clock } = await startHub(t, { devices: [stored] });
  let ready = false;
  hub.ready().then(() => (ready = true));
  clock.advance(STARTUP_WAIT_MS - 1);
  await Promise.resolve();
  assert.equal(ready, false);
  clock.advance(1);
  await hub.ready();
});

test('a part cannot be removed by itself; removing its lamp removes both', async (t) => {
  const { hub, drivers } = await startHub(t);
  drivers[0].report(sighting('1'), sighting('2', { parent: '1' }));
  const part = hub.devices()[1];
  assert.equal(part.parent, '000000000001');
  await assert.rejects(hub.remove(part.id), { code: 'conflict' });
  assert.deepEqual(await hub.remove('000000000001'), ['000000000001', '000000000002']);
  assert.deepEqual(hub.devices(), []);
});
