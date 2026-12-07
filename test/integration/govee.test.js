// The Govee driver end to end against a fake lamp on localhost, on a FakeClock moved by hand:
// discovery and who is believed, pacing, the frames each Change sends, the two-part rule, status
// reads, a lamp going away, and a loop on a part.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeClock } from '../support/fake-clock.js';
import { FakeLamp } from '../support/fake-lamp.js';
import { API, startTestApp } from '../support/test-app.js';
import { tick, until } from '../support/wait.js';

/** Ids as minted when the lamp is found: the lamp, then its ripple, ring and lower light. */
const LAMP = '000000000001';
const RIPPLE = '000000000002';
const RING = '000000000003';
const LOWER = '000000000004';
const GAP_MS = 150;
const RED = '#ff0000';

/** A whole frame as hex, from its meaningful bytes: zero padded to 19 bytes, then their XOR. */
function full(hex) {
  const bytes = Buffer.alloc(20);
  Buffer.from(hex, 'hex').copy(bytes);
  bytes[19] = bytes.subarray(0, 19).reduce((a, b) => a ^ b, 0);
  return bytes.toString('hex');
}
const POWER_ON = full('330101');
/** The frames of the last ptReal datagram the lamp received. */
const lastFrames = (lamp) => lamp.received.filter((d) => d.cmd === 'ptReal').at(-1).frames;

/**
 * The app with a Govee driver talking to a fake lamp, on a FakeClock. `play(ms)` moves the clock
 * 50 ms at a time and lets datagrams arrive between steps.
 */
async function startHome(t, { lampOptions = {}, dataDir, find = true, clock = new FakeClock() } = {}) {
  const lamp = new FakeLamp({ now: () => clock.now(), ...lampOptions });
  lamp.state.onOff = 1;
  await lamp.start();
  t.after(() => lamp.stop());
  if (!dataDir) {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  }
  const app = await startTestApp({ dataDir, clock, lamp, waitForBridge: false });
  t.after(() => app.stop());
  const home = {
    app,
    lamp,
    clock,
    dataDir,
    device: async (id) => (await app.get(`${API}/devices/${id}`)).body,
    govee: async () => (await app.get(`${API}/integrations/govee`)).body,
    async play(ms) {
      for (let moved = 0; moved < ms; moved += 50) {
        clock.advance(50);
        await tick(2);
      }
    },
    /** Sends a Change to a device and waits for its answer, moving the clock while it waits in the pacer. */
    async set(id, change) {
      let answer;
      app.post(`${API}/actions`, { actions: [{ device: id, set: change }] }).then((res) => (answer = res));
      while (!answer) {
        await tick(2);
        clock.advance(10);
      }
      return answer;
    },
    async find() {
      const res = await app.post(`${API}/integrations/govee/scan`, {});
      assert.equal(res.status, 200);
      await until(() => app.app.hub.devices().length === 4);
      await until(() => app.app.hub.device(LAMP)?.reachable);
    },
  };
  if (find) await home.find();
  return home;
}

test('before Look for lamps the driver says what to do and sends nothing', async (t) => {
  const home = await startHome(t, { find: false });
  await home.play(70_000);
  assert.equal(home.lamp.scans, 0);
  assert.deepEqual(home.lamp.received, []);
  const govee = await home.govee();
  assert.equal(govee.status, 'setup');
  assert.match(govee.message, /Turn on LAN Control for the lamp in the Govee Home app/);
  assert.deepEqual(govee.actions, [{ name: 'scan', label: 'Look for lamps' }]);
});

test('Look for lamps finds the lamp, reached at the address its datagram came from, as a lamp and three parts', async (t) => {
  // The lamp says it is at 192.168.1.30; it answers from 127.0.0.1, and only that reaches it.
  const home = await startHome(t);
  const { devices } = (await home.app.get(`${API}/devices`)).body;
  assert.deepEqual(
    devices.map((d) => [d.name, d.parent]),
    [
      ['Floor lamp', null],
      ['Floor lamp ripple', LAMP],
      ['Floor lamp ring', LAMP],
      ['Floor lamp lower light', LAMP],
    ],
  );
  const lamp = devices[0];
  assert.deepEqual(lamp.state, {
    on: true,
    brightness: 100,
    kelvin: null,
    color: null,
    effect: 'none',
    loop: null,
  });
  assert.equal(lamp.capabilities.on.assumed, undefined);
  assert.equal(lamp.capabilities.effect.assumed, true);
  assert.ok(lamp.capabilities.effect.values.includes('rainbow'));
  assert.equal(devices[2].capabilities.gradient.max, 8);
  assert.equal(devices[3].capabilities.color.access, 'r');
  assert.equal((await home.govee()).status, 'ok');
  assert.ok(home.lamp.received.some((d) => d.cmd === 'devStatus'));
});

test('a lamp not seen before is adopted only within two minutes of Look for lamps', async (t) => {
  const home = await startHome(t, { find: false });
  home.lamp.silent = true;
  await home.app.post(`${API}/integrations/govee/scan`, {});
  assert.match((await home.govee()).message, /Looking for lamps/);
  await home.play(121_000);
  assert.match((await home.govee()).message, /No lamp answered/);
  home.lamp.silent = false;
  await home.play(61_000);
  assert.ok(home.lamp.scans > 0, 'the periodic scan went out');
  assert.equal(home.app.app.hub.devices().length, 0);
});

for (const [what, lampOptions] of [
  ['a malformed device id', { device: 'AA:BB:not-hex' }],
  ['a malformed model', { sku: 'H60B0; rm' }],
  ['an ip that is not private', { ip: '8.8.8.8' }],
]) {
  test(`a scan reply with ${what} is dropped`, async (t) => {
    const home = await startHome(t, { lampOptions, find: false });
    await home.app.post(`${API}/integrations/govee/scan`, {});
    await until(() => home.lamp.scans > 0);
    await home.play(500);
    assert.equal(home.app.app.hub.devices().length, 0);
    assert.ok(home.app.logs.some((line) => line.includes('Dropped a Govee datagram')));
  });
}

test('Look for lamps at an address that is not private is refused', async (t) => {
  const home = await startHome(t, { find: false });
  const res = await home.app.post(`${API}/integrations/govee/scan`, { ip: '8.8.8.8' });
  assert.equal(res.status, 400);
  assert.equal(home.lamp.scans, 0);
});

test('one Change to the lamp goes out as datagrams 150 ms apart', async (t) => {
  const home = await startHome(t);
  const from = home.lamp.received.length;
  await home.set(LAMP, { on: true, brightness: 50, color: RED });
  await home.play(500);
  const sent = home.lamp.received.slice(from).filter((d) => d.cmd !== 'devStatus');
  assert.deepEqual(
    sent.map((d) => d.cmd),
    ['turn', 'brightness', 'ptReal'],
  );
  assert.deepEqual(sent[0].data, { value: 1 });
  assert.deepEqual(sent[1].data, { value: 50 });
  // A lamp colour goes to each lit part that shows colours: the ring (the ripple starts off).
  assert.deepEqual(sent[2].frames, [full('33052c0201ff00000000ff')]);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i].at - sent[i - 1].at >= GAP_MS);
});

test('a colour for a part sends no power frame; switching it on sends power, part, colour and brightness', async (t) => {
  const home = await startHome(t);
  await home.set(RING, { color: '#0000ff' });
  assert.deepEqual(lastFrames(home.lamp), [full('33052c02010000ff0000ff')]);
  await home.set(RIPPLE, { on: true, color: RED, brightness: 40 });
  const frames = lastFrames(home.lamp);
  assert.equal(frames[0], POWER_ON);
  assert.ok(frames.includes(full('33300101')));
  assert.ok(frames.includes(full('33052c0101ff00000000')));
  assert.ok(frames.includes(full('33052c010228')));
});

test('a colour for a part of a lamp that is off sends nothing', async (t) => {
  const home = await startHome(t);
  await home.set(LAMP, { on: false });
  const before = home.lamp.received.length;
  const res = await home.set(RING, { color: RED });
  assert.match(JSON.stringify(res.body), /device_off/);
  assert.equal(home.lamp.received.length, before);
});

test('eight ring colours and power fit in one datagram of at most twelve frames', async (t) => {
  const home = await startHome(t);
  const gradient = ['#ff0000', '#ff8000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#8000ff', '#ff00ff'];
  await home.set(RING, { on: true, gradient });
  const last = home.lamp.received.at(-1);
  assert.equal(last.cmd, 'ptReal');
  assert.ok(last.frames.length <= 12);
  assert.equal(last.frames.filter((f) => f.startsWith('33052c0201')).length, 8);
  assert.deepEqual((await home.device(RING)).state.gradient, gradient);
});

test('a shorter gradient is stretched over the eight segments, and kept as it was sent', async (t) => {
  const home = await startHome(t);
  await home.set(RING, { gradient: [RED, '#0000ff'] });
  // Segments 1-4 red, 5-8 blue: one frame each, through the mask.
  assert.deepEqual(lastFrames(home.lamp), [full('33052c0201ff000000000f'), full('33052c02010000ff0000f0')]);
  await home.play(3500); // the lamp's next report
  assert.deepEqual((await home.device(RING)).state.gradient, [RED, '#0000ff']);
});

test('lighting the lower light while the ripple and ring are lit drops the ripple, as the lamp does', async (t) => {
  const home = await startHome(t);
  await home.set(LOWER, { on: false });
  await home.set(RIPPLE, { on: true });
  await home.set(LOWER, { on: true });
  const frames = lastFrames(home.lamp);
  const [rippleOff, lowerOn] = [frames.indexOf(full('33300100')), frames.indexOf(full('33300301'))];
  assert.ok(rippleOff >= 0 && rippleOff < lowerOn, 'the ripple goes off before the lower light comes on');
  assert.equal((await home.device(RIPPLE)).state.on, false);
  assert.equal((await home.device(RING)).state.on, true);
  assert.equal((await home.device(LOWER)).state.on, true);
});

test('a status reply within 3 s of a command is ignored; the one after is believed, its colour never', async (t) => {
  const home = await startHome(t);
  await home.set(RING, { color: RED });
  await home.play(14_000 - (home.clock.now() % 15_000));
  home.lamp.lagging = true;
  await home.set(LAMP, { brightness: 30 });
  await home.play(1500); // the 15 s poll lands here, with the brightness from before
  assert.equal((await home.device(LAMP)).state.brightness, 30);
  home.lamp.lagging = false;
  await home.play(2000); // the driver asks once more when 3 s are up
  assert.equal((await home.device(LAMP)).state.brightness, 30);
  home.lamp.state.brightness = 80; // changed in the Govee app
  await home.play(15_000);
  assert.equal((await home.device(LAMP)).state.brightness, 80);
  assert.equal((await home.device(RING)).state.color, RED);
});

test('a lamp that stops answering is unreachable after three missed polls, and comes back', async (t) => {
  const home = await startHome(t);
  home.lamp.silent = true;
  await home.play(61_000);
  assert.equal((await home.device(LAMP)).reachable, false);
  assert.equal((await home.device(RING)).reachable, false);
  assert.equal((await home.govee()).status, 'unreachable');
  assert.equal(home.app.logs.filter((line) => line.includes('Lamp stopped answering')).length, 1);
  home.lamp.silent = false;
  await home.play(15_000);
  assert.equal((await home.device(LAMP)).reachable, true);
  assert.equal((await home.govee()).status, 'ok');
});

test('a loop on the ring stays within the lamp budget of two datagrams a second', async (t) => {
  const home = await startHome(t);
  const loop = { colors: ['#ff0000', '#00ff00', '#0000ff'], periodMs: 5000 };
  await home.set(RING, { loop });
  const from = home.clock.now();
  await home.play(10_000);
  const frames = home.lamp.received.filter((d) => d.cmd === 'ptReal' && d.at > from);
  assert.ok(frames.length >= 5, `${frames.length} frames in 10 s`);
  assert.ok(frames.length <= 21, `${frames.length} frames in 10 s`);
  assert.ok(frames.every((d) => d.frames.length <= 12 && !d.frames.includes(POWER_ON)));
  assert.deepEqual((await home.device(RING)).state.loop.colors, loop.colors);
});

test('what was last set on the parts survives a restart', async (t) => {
  const home = await startHome(t);
  await home.set(RIPPLE, { on: true, speed: 70 });
  await home.app.stop();
  const again = await startHome(t, { dataDir: home.dataDir, find: false });
  await until(() => again.app.app.hub.device(RIPPLE)?.reachable);
  assert.equal((await again.device(RIPPLE)).state.speed, 70);
});
