// The Zigbee driver end to end on a fake stick, on a FakeClock moved by hand: reading state, joining,
// pacing one bulb, who answers, the stick coming and going, and a bulb moving over from the bridge.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeBridge } from '../support/fake-bridge.js';
import { FakeClock } from '../support/fake-clock.js';
import { BUTTON, FakeZigbee } from '../support/fake-zigbee.js';
import { API, startTestApp } from '../support/test-app.js';
import { tick, until } from '../support/wait.js';

/** The same address as the fake bridge's light 1, as the stick spells it. */
const IEEE = '0x0017880100000001';
const OTHER = '0x0017880100000002';
const FIRST = '000000000001';
const FAILS_AFTER_MS = 3000;
const RETRY_MS = 30_000;

/** The app with a Zigbee driver on a fake stick, its bulbs set up by `prepare` before it starts. */
async function startHome(t, { prepare = () => {}, dataDir, bridge, nodeVersion } = {}) {
  const clock = new FakeClock();
  const stick = new FakeZigbee({ clock });
  prepare(stick);
  if (!dataDir) {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  }
  const app = await startTestApp({
    dataDir,
    clock,
    zigbee: stick,
    waitForBridge: Boolean(bridge),
    nodeVersion,
  });
  t.after(() => app.stop());
  const home = {
    app,
    stick,
    clock,
    dataDir,
    device: async (id = FIRST) => (await app.get(`${API}/devices/${id}`)).body,
    zigbee: async () => (await app.get(`${API}/integrations/zigbee`)).body,
    /** Moves the clock, letting what it sets off run between steps. */
    async play(ms, step = 50) {
      for (let moved = 0; moved < ms; moved += step) {
        clock.advance(step);
        await tick();
      }
    },
    /** Runs actions, moving the clock until they are answered. */
    async act(...actions) {
      let answer;
      app.post(`${API}/actions`, { actions }).then((res) => (answer = res));
      for (const deadline = Date.now() + 5000; !answer && Date.now() < deadline;) {
        await tick(1);
        clock.advance(10);
      }
      return answer;
    },
    set: (id, change) => home.act({ device: id, set: change }),
  };
  await home.play(1000);
  return home;
}
const withBulb = { prepare: (stick) => stick.add(IEEE) };
const bulbOf = (home) => [...home.stick.controller.getDevicesIterator()][1];

// ---- what a bulb shows ------------------------------------------------------------------------

test('a bulb on the network is read at start, and shows what it answers', async (t) => {
  const home = await startHome(t, withBulb);
  const bulb = await home.device();
  assert.equal(bulb.integration, 'zigbee');
  assert.equal(bulb.name, 'Colour bulb');
  assert.equal(bulb.reachable, true);
  assert.deepEqual(bulb.capabilities.kelvin, { type: 'number', min: 2203, max: 7042, unit: 'K' });
  assert.deepEqual(bulb.state, { on: true, brightness: 50, kelvin: 2703, color: '#fab577', loop: null });
  assert.deepEqual(await home.zigbee(), {
    id: 'zigbee',
    name: 'Zigbee',
    status: 'ok',
    message: null,
    actions: [{ name: 'join', label: 'Add a device' }],
  });
});

test('a Change is sent as Zigbee commands, and the state then shows it', async (t) => {
  const home = await startHome(t, withBulb);
  const res = await home.set(FIRST, { on: true, brightness: 100, kelvin: 4000, transitionMs: 1000 });
  assert.equal(res.status, 200);
  assert.deepEqual(bulbOf(home).commands, [
    ['genLevelCtrl', 'moveToLevelWithOnOff', { level: 254, transtime: 10 }],
    ['lightingColorCtrl', 'moveToColorTemp', { colortemp: 250, transtime: 10 }],
  ]);
  const { state } = await home.device();
  assert.deepEqual([state.brightness, state.kelvin], [100, 4000]);
});

test('a bulb whose power returns is read again', async (t) => {
  const home = await startHome(t, withBulb);
  const bulb = bulbOf(home);
  bulb.attributes.currentLevel = 254;
  home.stick.controller.emit('deviceAnnounce', { device: bulb });
  await home.play(500);
  assert.equal((await home.device()).state.brightness, 100);
});

test('a report that could be older than a command is not shown', async (t) => {
  const home = await startHome(t, withBulb);
  await home.set(FIRST, { on: false });
  const report = { type: 'attributeReport', device: bulbOf(home), cluster: 'genOnOff', data: { onOff: 1 } };
  home.stick.controller.emit('message', report);
  assert.equal((await home.device()).state.on, false);
  await home.play(1100);
  home.stick.controller.emit('message', report);
  assert.equal((await home.device()).state.on, true);
});

test('a drag on one bulb never piles up: what comes while it answers is sent as one, and others do not wait', async (t) => {
  const home = await startHome(t, {
    prepare: (stick) => {
      stick.add(IEEE);
      stick.add(OTHER);
    },
  });
  const [, slow, other] = [...home.stick.controller.getDevicesIterator()];
  slow.answerMs = 400;
  const drag = [];
  for (let n = 1; n <= 20; n++) {
    drag.push(home.app.post(`${API}/actions`, { actions: [{ device: FIRST, set: { brightness: n } }] }));
    if (n === 4)
      drag.push(
        home.app.post(`${API}/actions`, { actions: [{ device: '000000000002', set: { on: false } }] }),
      );
    await tick(5);
    await home.play(50);
  }
  assert.deepEqual(other.commands, [['genOnOff', 'off', {}]]);
  await home.play(1000);
  await Promise.all(drag);
  assert.ok(slow.commands.length <= 5, `${slow.commands.length} commands for 20 changes in 1 s`);
  assert.equal(slow.commands.at(-1)[2].level, 51, 'the last one sent is where the finger stopped');
});

// ---- who answers ------------------------------------------------------------------------------

test('a bulb that does not answer fails after 3 seconds and the others are not delayed', async (t) => {
  const home = await startHome(t, {
    prepare: (stick) => {
      stick.add(IEEE);
      stick.add(OTHER);
    },
  });
  const [, silent, other] = [...home.stick.controller.getDevicesIterator()];
  silent.silent = true;
  const before = home.clock.now();
  const res = await home.act({ group: 'all', set: { on: false } });
  const took = home.clock.now() - before;
  assert.ok(took >= FAILS_AFTER_MS && took < FAILS_AFTER_MS + 500, `${took} ms`);
  assert.deepEqual(
    res.body.results.map(({ device, ok, error }) => [device, ok, error?.code]),
    [
      [FIRST, false, 'device_unreachable'],
      ['000000000002', true, undefined],
    ],
  );
  assert.deepEqual(other.commands, [['genOnOff', 'off', {}]]);
});

test('two failures make a bulb unreachable, and any frame from it makes it reachable and read again', async (t) => {
  const home = await startHome(t, withBulb);
  const bulb = bulbOf(home);
  bulb.silent = true;
  await home.set(FIRST, { on: true });
  assert.equal((await home.device()).reachable, true, 'one lost command is ordinary');
  await home.play(RETRY_MS + FAILS_AFTER_MS + 100, 500);
  assert.equal((await home.device()).reachable, false, 'nor did it answer when it was asked');
  const asked = bulb.reads;
  await home.play(5 * 60_000, 1000);
  assert.ok(bulb.reads - asked >= 2 && bulb.reads - asked <= 4, 'asked again, less and less often');

  bulb.silent = false;
  bulb.attributes.onOff = 0;
  bulb.heard();
  await home.play(1000);
  const { reachable, state } = await home.device();
  assert.deepEqual([reachable, state.on], [true, false]);
});

test('a command the bulb refuses is an error, but the bulb is there', async (t) => {
  const home = await startHome(t, withBulb);
  bulbOf(home).refusal = Object.assign(new Error('Status FAILURE'), { code: 1 });
  for (let n = 0; n < 3; n++) {
    const res = await home.set(FIRST, { on: true });
    assert.deepEqual([res.status, res.body.error.code], [502, 'device_refused']);
  }
  assert.equal((await home.device()).reachable, true);
});

test('a bulb that answers nothing at first is tried every two seconds for 20 s after a start, before that counts against it', async (t) => {
  const home = await startHome(t, {
    prepare: (stick) => {
      stick.add(IEEE).refusal = new Error('Delivery failed');
      stick.add(OTHER).silent = true;
    },
  });
  const [, late, absent] = [...home.stick.controller.getDevicesIterator()];
  await home.play(12_000);
  assert.ok(late.reads >= 5 && late.reads <= 8, `read ${late.reads} times`);
  late.refusal = null;
  await home.play(3000);
  const { reachable, state } = await home.device();
  assert.deepEqual([reachable, state.on], [true, true], 'at once, not at the next ping');

  await home.play(10_000);
  assert.equal(home.app.app.hub.devices().find(({ id }) => id !== FIRST).reachable, false);
  const reads = absent.reads;
  await home.play(20_000);
  assert.equal(absent.reads, reads, 'left alone until the next ping');
});

test('a button is listed with nothing to control, and never asked anything', async (t) => {
  const home = await startHome(t, { prepare: (stick) => stick.add(IEEE, BUTTON) });
  const button = await home.device();
  assert.deepEqual([button.kind, button.capabilities, button.reachable], ['other', {}, true]);
  await home.play(30 * 60_000, 10_000);
  assert.equal(bulbOf(home).reads, 0);
});

// ---- joining and leaving ----------------------------------------------------------------------

test('a bulb joins: the card says how, and the bulb is there with its state within seconds', async (t) => {
  const home = await startHome(t);
  const res = await home.app.post(`${API}/integrations/zigbee/join`, {});
  assert.equal(res.status, 200);
  assert.deepEqual(home.stick.joins, [120]);
  const joining = await home.zigbee();
  assert.match(joining.message, /switch the bulb off and on 5 times, about a second apart, and leave it on/);
  assert.deepEqual(joining.actions, [{ name: 'stopJoin', label: 'Stop adding' }]);

  home.stick.join(IEEE);
  await home.play(2000);
  const bulb = await home.device();
  assert.deepEqual([bulb.reachable, bulb.state.kelvin], [true, 2703]);

  await home.app.post(`${API}/integrations/zigbee/stopJoin`, {});
  assert.deepEqual(home.stick.joins, [120, 0]);
  assert.deepEqual((await home.zigbee()).actions, [{ name: 'join', label: 'Add a device' }]);
});

test('a removed bulb is told to leave the network, and is forgotten even if it does not answer', async (t) => {
  const home = await startHome(t, withBulb);
  bulbOf(home).silent = true;
  let status;
  home.app.delete(`${API}/devices/${FIRST}`).then((res) => (status = res.status));
  await home.play(FAILS_AFTER_MS + 200);
  await until(() => status);
  assert.equal(status, 204);
  assert.equal(bulbOf(home).left, true);
  assert.deepEqual(home.app.app.hub.devices(), []);
});

test('a bulb that leaves by itself stays listed, unreachable', async (t) => {
  const home = await startHome(t, withBulb);
  home.stick.controller.emit('deviceLeave', { ieeeAddr: IEEE });
  assert.equal((await home.device()).reachable, false);
});

// ---- the stick --------------------------------------------------------------------------------

test('without the stick the server runs, says so plainly, and tries again until it is there', async (t) => {
  const home = await startHome(t, {
    prepare: (stick) => {
      stick.startError = new Error('No such port');
      stick.add(IEEE);
    },
  });
  const away = await home.zigbee();
  assert.deepEqual([away.status, away.actions], ['unreachable', []]);
  assert.match(away.message, /Check that it is plugged into this Mac/);
  await home.play(3 * RETRY_MS, 1000);
  assert.equal(home.stick.starts, 4);
  assert.equal(home.app.logs.filter((line) => /WARN .*Zigbee stick/.test(line)).length, 1, 'logged once');

  home.stick.startError = null;
  await home.play(RETRY_MS, 1000);
  assert.equal((await home.zigbee()).status, 'ok');
  assert.equal((await home.device()).reachable, true);
});

test('a stick unplugged while running: its bulbs read unreachable until it is back', async (t) => {
  const home = await startHome(t, withBulb);
  home.stick.unplug();
  await tick();
  assert.equal((await home.zigbee()).status, 'unreachable');
  assert.equal((await home.device()).reachable, false);
  assert.equal((await home.set(FIRST, { on: true })).body.error.code, 'device_unreachable');
  assert.equal(home.stick.closed, 1);
  await home.play(RETRY_MS + 1000, 500);
  assert.equal((await home.zigbee()).status, 'ok');
  assert.equal((await home.device()).reachable, true);
});

test('a stick that starts a new network over an old one is stopped, naming the copy to put back', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const network = {
    panID: 4660,
    extendedPanID: [1, 2, 3, 4, 5, 6, 7, 8],
    networkKey: Array.from({ length: 16 }, (_, i) => 200 + i),
    channelList: [20],
  };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ zigbee: network }));
  fs.mkdirSync(path.join(dataDir, 'zigbee'));
  fs.writeFileSync(path.join(dataDir, 'zigbee', 'database.db'), 'the bulbs');
  const home = await startHome(t, { dataDir, prepare: (stick) => (stick.startResult = 'reset') });
  assert.deepEqual(home.stick.options.network, network);
  const zigbee = await home.zigbee();
  assert.equal(zigbee.status, 'unreachable');
  const copy = /files are in (\S+) in the data folder/.exec(zigbee.message)[1];
  assert.equal(fs.readFileSync(path.join(dataDir, copy, 'database.db'), 'utf8'), 'the bulbs');
  await home.play(5 * RETRY_MS, 5000);
  assert.deepEqual([home.stick.starts, home.stick.closed], [1, 1]);
  assert.ok(!home.app.logs.some((line) => line.includes('200,201')), 'the key is never logged');
});

test('a first start makes a network; one on a Node version the stack does not list says so', async (t) => {
  const home = await startHome(t, {
    prepare: (stick) => (stick.startResult = 'reset'),
    nodeVersion: '26.14.0',
  });
  const { status, message } = await home.zigbee();
  assert.equal(status, 'ok');
  assert.match(message, /runs on Node 26.14, which the Zigbee stack does not list/);
  assert.equal(home.stick.options.network.networkKey.length, 16);
});

test('a Node version that loses the stick’s data never opens it', async (t) => {
  const home = await startHome(t, { nodeVersion: '26.8.0' });
  assert.equal((await home.zigbee()).status, 'unreachable');
  assert.match((await home.zigbee()).message, /Install the service with Node 24/);
  await home.play(2 * RETRY_MS, 5000);
  assert.equal(home.stick.starts, 0);
});

// ---- with the rest of the app -----------------------------------------------------------------

test('a loop on one bulb keeps to about a command a second', async (t) => {
  const home = await startHome(t, withBulb);
  bulbOf(home).answerMs = 175;
  await home.set(FIRST, { loop: { colors: ['#ff0000', '#0000ff'], periodMs: 5000 } });
  const before = bulbOf(home).commands.length;
  await home.play(10_000);
  const sent = bulbOf(home).commands.length - before;
  assert.ok(sent >= 8 && sent <= 11, `${sent} commands in 10 s`);
});

test('a bulb moves from the bridge to the stick once its bridge copy is unreachable, and keeps its id', async (t) => {
  const bridge = new FakeBridge({ lights: { 1: { name: 'Desk lamp', on: true } }, rooms: {} });
  await bridge.start();
  t.after(() => bridge.stop());
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
  const home = await startHome(t, { dataDir, bridge });
  assert.equal((await home.device()).integration, 'hue');

  home.stick.join(IEEE);
  await home.play(2000);
  assert.equal((await home.device()).integration, 'hue', 'the bridge still reaches it');

  bridge.setReachable(1, false);
  await until(() => home.app.app.hub.device(FIRST).integration === 'zigbee');
  const { name, reachable, integration } = await home.device();
  assert.deepEqual([name, reachable, integration], ['Desk lamp', true, 'zigbee']);
  assert.equal(home.app.app.hub.devices().length, 1);
  await home.set(FIRST, { on: false });
  assert.deepEqual(bulbOf(home).commands, [['genOnOff', 'off', {}]]);

  bridge.removeLight(1);
  await home.app.sync();
  assert.deepEqual((await home.device()).integration, 'zigbee', 'the bridge forgetting it changes nothing');
});
