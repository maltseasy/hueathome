// Loops and long fades end to end against a fake bridge, on a FakeClock moved by hand: the budget,
// the override rules, fade to off, and what survives a restart.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeBridge } from '../support/fake-bridge.js';
import { FakeClock } from '../support/fake-clock.js';
import { resourceId } from '../support/fake-hue-resources.js';
import { API, startTestApp } from '../support/test-app.js';
import { tick } from '../support/wait.js';

/** The Hue driver's budget for the animator (HueDriver.commandsPerSecond). */
const HUE_FRAMES_PER_SECOND = 5;
const LOOP = { colors: ['#ff0000', '#00ff00', '#0000ff'], periodMs: 5000 };
const id = (n) => n.toString(16).padStart(12, '0');
const LIGHT = (n) => `/clip/v2/resource/light/${resourceId('light', n)}`;
const colourLight = (n, extra = {}) => ({
  name: `Light ${n}`,
  on: true,
  brightness: 50,
  mirek: null,
  xy: { x: 0.7, y: 0.3 },
  ...extra,
});

/**
 * A bridge with `count` colour lights, all on, in one room (whose id is the one after the lights'),
 * and the app on a FakeClock. `play(ms)` moves the clock 100 ms at a time, letting each request
 * be answered before the next step, and stamps every PUT the bridge receives with the clock time.
 */
async function startHome(t, { count = 2, lights = {}, dataDir, clock = new FakeClock(), bridge } = {}) {
  if (!bridge) {
    const specs = Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 1, colourLight(i + 1)]));
    const all = Object.keys(specs).map(Number);
    bridge = new FakeBridge({
      lights: { ...specs, ...lights },
      rooms: { 1: { name: 'Lounge', lights: all } },
    });
    await bridge.start();
    t.after(() => bridge.stop());
  }
  if (!dataDir) {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
  }
  const app = await startTestApp({ dataDir, clock });
  t.after(() => app.stop());
  await app.settle();
  const puts = [];
  const seen = bridge.puts.length;
  const stamp = () => {
    for (const put of bridge.puts.slice(seen + puts.length)) puts.push({ ...put, at: clock.now() });
  };
  const home = {
    app,
    bridge,
    clock,
    dataDir,
    puts,
    /** Puts to light n since `from` (a clock time). */
    putsTo: (n, from = -Infinity) => puts.filter((put) => put.path === LIGHT(n) && put.at >= from),
    async play(ms) {
      for (let moved = 0; moved < ms; moved += 100) {
        clock.advance(100);
        await app.settle();
        stamp();
      }
    },
    /** Sends actions without waiting (a command may wait in the pacer for the clock), then plays until answered. */
    async act(...actions) {
      let answer;
      const before = bridge.received.length;
      const sent = app.post(`${API}/actions`, { actions }).then((res) => (answer = res));
      // The clock stands still until the request has reached the server and its first command, if any, the bridge.
      for (let i = 0; i < 50 && !answer && bridge.received.length === before; i++) await tick(1);
      stamp();
      for (let i = 0; i < 200 && !answer; i++) await home.play(100);
      await sent;
      stamp();
      return answer;
    },
    state: async (n) => (await app.get(`${API}/devices/${id(n)}`)).body.state,
  };
  return home;
}

test('a room loop spreads its palette, sends only colours, and never spends more than the bridge budget', async (t) => {
  const home = await startHome(t, { count: 12 });
  const lounge = id(13);
  const start = home.clock.now();
  const res = await home.act({ group: lounge, set: { loop: LOOP } });
  assert.equal(res.status, 200);
  assert.equal(res.body.results.length, 12);

  const first = home.puts.filter((put) => put.at >= start);
  assert.equal(first.length, 12, 'one command per light starts it');
  const colours = new Set(first.map((put) => JSON.stringify(put.body.color.xy)));
  assert.ok(colours.size >= 3, 'member i of n starts i/n of the way round');
  const phases = await Promise.all([1, 2, 3, 4].map(async (n) => (await home.state(n)).loop.phase));
  assert.deepEqual(phases, [0, 1 / 12, 2 / 12, 3 / 12]);

  const from = home.clock.now();
  await home.play(30_000);
  const frames = home.puts.filter((put) => put.at > from);
  for (const { body } of frames) {
    assert.deepEqual(Object.keys(body).sort(), ['color', 'dynamics'], 'a frame never switches or dims');
  }
  for (let windowStart = from; windowStart < from + 30_000; windowStart += 100) {
    const inWindow = frames.filter((put) => put.at > windowStart && put.at <= windowStart + 1000);
    assert.ok(inWindow.length <= HUE_FRAMES_PER_SECOND, `${inWindow.length} frames in one second`);
  }
  assert.ok(frames.length >= 30 * HUE_FRAMES_PER_SECOND * 0.9, `${frames.length} frames in 30 s`);
  for (let n = 1; n <= 12; n++) assert.ok(home.putsTo(n, from).length >= 10, `light ${n} moves`);
  // Twelve lights on five commands a second: each turns every 2.4 s, and the lamp glides between.
  assert.ok(frames.every((put) => put.body.dynamics.duration === 2400));
});

test("a person's command is sent within one gap while a loop plays", async (t) => {
  const home = await startHome(t, { count: 12 });
  await home.act({ group: id(13), set: { loop: LOOP } });
  await home.play(3000);
  const asked = home.clock.now();
  await home.act({ device: id(1), set: { brightness: 20 } });
  const dimmed = home.putsTo(1, asked).find((put) => put.body.dimming);
  assert.ok(dimmed, 'the brightness was sent');
  assert.ok(dimmed.at - asked <= 200, `sent ${dimmed.at - asked} ms after it was asked for`);
  assert.notEqual((await home.state(1)).loop, null, 'dimming leaves the loop playing');
});

test('Stop ends a room loop: no more frames, and the lights keep their last colour', async (t) => {
  const home = await startHome(t, { count: 3 });
  await home.act({ group: id(4), set: { loop: LOOP } });
  await home.play(5000);
  const stop = await home.act({ group: id(4), set: { loop: null } });
  assert.equal(stop.status, 200);
  const after = home.clock.now();
  await home.play(5000);
  assert.deepEqual(
    home.puts.filter((put) => put.at > after),
    [],
  );
  assert.equal((await home.state(1)).loop, null);
  assert.equal(home.app.logs.filter((l) => /Stopped loop .*reason="changed by hand"/.test(l)).length, 3);
});

test('a colour, switching off, a report that the light is off and an effect each end a loop', async (t) => {
  const home = await startHome(t, { lights: { 2: colourLight(2, { effects: ['candle'] }) } });
  const loop = () => home.act({ device: id(1), set: { loop: LOOP } });
  const looping = async () => (await home.state(1)).loop !== null;

  await loop();
  await home.act({ device: id(1), set: { color: '#ffffff' } });
  assert.equal(await looping(), false, 'a colour');
  await loop();
  await home.act({ device: id(1), set: { on: false } });
  assert.equal(await looping(), false, 'switching off');
  await home.act({ device: id(1), set: { on: true, loop: LOOP } });
  assert.equal(await looping(), true, 'a loop with "on" lights the light');
  home.bridge.update(1, { on: { on: false } });
  await home.play(200);
  assert.equal(await looping(), false, 'a report that it is off');

  await home.act({ device: id(2), set: { loop: LOOP } });
  home.bridge.update(2, { effects_v2: { status: { effect: 'candle' } } });
  await home.play(200);
  assert.equal((await home.state(2)).loop, null, 'an effect started in the Hue app');
  for (const reason of ['changed by hand', 'switched off', 'effect started']) {
    assert.ok(
      home.app.logs.some((l) => l.includes(`Stopped loop`) && l.includes(reason)),
      reason,
    );
  }
});

test("an unreachable light's loop pauses and carries on in place when it is back", async (t) => {
  const home = await startHome(t);
  await home.act({ device: id(1), set: { loop: LOOP } });
  home.bridge.setReachable(1, false);
  await home.play(200);
  const away = home.clock.now();
  await home.play(5000);
  assert.deepEqual(home.putsTo(1, away), []);
  assert.notEqual((await home.state(1)).loop, null);
  home.bridge.setReachable(1, true);
  await home.play(3000);
  assert.ok(home.putsTo(1, away).length > 0);
});

test('a long fade is stepped by the server and lands exactly; a command by hand stops it', async (t) => {
  const home = await startHome(t);
  const start = home.clock.now();
  await home.act({ device: id(1), set: { brightness: 100, transitionMs: 60_000 } });
  await home.play(61_000);
  const steps = home.putsTo(1, start).map((put) => [put.at - start, put.body.dimming.brightness]);
  // The bulb fades itself over ten seconds at a time, so the server sends where it should be next.
  assert.deepEqual(steps, [
    [0, 58],
    [10_000, 67],
    [20_000, 75],
    [30_000, 83],
    [40_000, 92],
    [50_000, 100],
  ]);
  assert.equal((await home.state(1)).brightness, 100);
  assert.ok(home.app.logs.some((l) => /Stopped fade device=000000000001 reason=finished/.test(l)));

  await home.act({ device: id(2), set: { brightness: 1, transitionMs: 60_000 } });
  await home.act({ device: id(2), set: { brightness: 70 } });
  const byHand = home.clock.now();
  await home.play(30_000);
  assert.deepEqual(home.putsTo(2, byHand + 1), [], 'nothing more is sent');
  assert.ok(home.app.logs.some((l) => /Stopped fade device=000000000002 reason="changed by hand"/.test(l)));
});

test('fade to off ends off, and the light comes back at its brightness, unless someone set one', async (t) => {
  const home = await startHome(t);
  const start = home.clock.now();
  await home.act({ device: id(1), set: { on: false, transitionMs: 20_000 } });
  await home.play(21_000);
  const sent = home.putsTo(1, start).map((put) => put.body);
  assert.deepEqual(sent.at(-1).on, { on: false });
  assert.deepEqual(sent.at(-2).dimming, { brightness: 1 }, 'down to the lowest first');
  assert.equal((await home.state(1)).on, false);

  const back = home.clock.now();
  await home.act({ device: id(1), set: { on: true } });
  assert.deepEqual(home.putsTo(1, back)[0].body.dimming, { brightness: 50 }, 'not at 1 %');

  await home.act({ device: id(1), set: { on: false, transitionMs: 20_000 } });
  await home.play(21_000);
  await home.act({ device: id(1), set: { on: true, brightness: 30 } });
  await home.act({ device: id(1), set: { on: false } });
  const again = home.clock.now();
  await home.act({ device: id(1), set: { on: true } });
  assert.equal(home.putsTo(1, again)[0].body.dimming, undefined, 'a brightness someone set clears it');
});

test('a fade whose end passed five minutes ago lands after a restart; one that ended an hour ago does not', async (t) => {
  for (const [late, lands] of [
    [5 * 60_000, true],
    [60 * 60_000, false],
  ]) {
    const clock = new FakeClock();
    const first = await startHome(t, { clock });
    await first.act({ device: id(1), set: { brightness: 100, transitionMs: 600_000 } });
    await first.play(1000);
    await first.app.stop();
    clock.advance(600_000 + late);
    const second = await startHome(t, { clock, bridge: first.bridge, dataDir: first.dataDir });
    const restarted = clock.now();
    await second.play(1000);
    const landed = second.putsTo(1, restarted).map((put) => put.body.dimming?.brightness);
    assert.deepEqual(landed, lands ? [100] : [], `late by ${late} ms`);
    if (!lands) assert.ok(second.app.logs.some((l) => /Stopped fade .*reason="ended too long ago"/.test(l)));
  }
});

test('a loop is kept in home.json and carries on in phase after a restart', async (t) => {
  const clock = new FakeClock();
  const first = await startHome(t, { clock });
  await first.act({ device: id(1), set: { loop: { ...LOOP, phase: 0.25 } } });
  first.app.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(first.dataDir, 'home.json'), 'utf8'));
  assert.deepEqual(saved.runtime.activities, { [id(1)]: { type: 'loop', ...LOOP, phase: 0.25 } });
  await first.app.stop();
  clock.advance(60_000);
  const second = await startHome(t, { clock, bridge: first.bridge, dataDir: first.dataDir });
  assert.deepEqual((await second.state(1)).loop, { ...LOOP, phase: 0.25 });
  const back = clock.now();
  await second.play(3000);
  assert.ok(second.putsTo(1, back).length > 0, 'frames again');
});

test('a scene with a loop is dynamic: recalling it starts the loop at once, and capture keeps it', async (t) => {
  const home = await startHome(t);
  await home.act({ device: id(1), set: { loop: { ...LOOP, phase: 0.5 } } });
  const scene = (await home.app.post(`${API}/scenes`, { name: 'Party', groupId: id(3) })).body;
  assert.deepEqual(scene.states[id(1)], { on: true, brightness: 50, loop: { ...LOOP, phase: 0.5 } });
  await home.act({ device: id(1), set: { color: '#ffffff' } });
  const recalled = home.clock.now();
  await home.act({ scene: scene.id, transitionMs: 60_000 });
  const firstPut = home.putsTo(1, recalled)[0];
  assert.ok(firstPut.body.color, 'the loop starts with the command that recalls it');
  assert.ok(firstPut.body.dynamics.duration <= 10_000, 'no long fade for a loop');
  assert.deepEqual((await home.state(1)).loop, { ...LOOP, phase: 0.5 });
});
