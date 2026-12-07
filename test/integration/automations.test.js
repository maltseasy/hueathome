// Automations end to end against a fake bridge, on a FakeClock moved by hand: runs at their time,
// the lateness rules after a sleep or a restart, clock changes, guards, runs waiting for a light,
// what survives a crash, and the documents' rules.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readEvents } from '../support/event-reader.js';
import { FakeBridge } from '../support/fake-bridge.js';
import { FakeClock } from '../support/fake-clock.js';
import { API, startTestApp } from '../support/test-app.js';
import { until } from '../support/wait.js';

const id = (n) => n.toString(16).padStart(12, '0');
const ROOM = id(3);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const TORONTO = { timeZone: 'America/Toronto' };
const colourLight = (n) => ({
  name: `Light ${n}`,
  on: true,
  brightness: 50,
  mirek: null,
  xy: { x: 0.7, y: 0.3 },
});

/** An instant from a Toronto wall time, "2026-12-04 07:00" (EST, -5; EDT, -4, from 14 March 2027). */
const toronto = (text, offsetHours = 5) => {
  const [date, time] = text.split(' ');
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h + offsetHours, mi);
};

/**
 * Two colour lights in one room (lights 1 and 2, the room 3), the home in Toronto, and the app on a
 * FakeClock that starts at `start`. New automations get ids from 4 on.
 */
async function startHome(
  t,
  { start = toronto('2026-12-04 07:00'), clock, dataDir, bridge, home = TORONTO } = {},
) {
  clock ??= new FakeClock(start);
  if (!bridge) {
    bridge = new FakeBridge({
      lights: { 1: colourLight(1), 2: colourLight(2) },
      rooms: { 1: { name: 'Bedroom', lights: [1, 2] } },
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
  if (home) await app.patch(`${API}/home`, home);
  return {
    app,
    bridge,
    clock,
    dataDir,
    /** PUTs to the room's grouped light, as {on, brightness}. */
    roomPuts: () =>
      bridge.puts
        .filter((put) => put.path.includes('/grouped_light/'))
        .map(({ body }) => ({ on: body.on?.on, brightness: body.dimming?.brightness })),
    /** Moves the clock on `ms` in steps of `stepMs`, letting each step's requests be answered. */
    async pass(ms, stepMs = 1000) {
      for (let moved = 0; moved < ms; moved += stepMs) {
        clock.advance(Math.min(stepMs, ms - moved));
        await app.settle();
      }
    },
    create: async (automation) => (await app.post(`${API}/automations`, automation)).body,
    automation: async (n) => (await app.get(`${API}/automations/${n}`)).body,
    logged: (pattern) => app.logs.filter((line) => pattern.test(line)),
  };
}

const offAt = (time, extra = {}) => ({
  name: `Off at ${time}`,
  when: { time },
  actions: [{ group: ROOM, set: { on: false } }],
  ...extra,
});

test('an automation runs at its time, then shows when it ran and when it runs next', async (t) => {
  const home = await startHome(t);
  const created = await home.create(offAt('07:30'));
  assert.deepEqual(created, {
    id: id(4),
    name: 'Off at 07:30',
    enabled: true,
    when: { time: '07:30' },
    actions: [{ group: ROOM, set: { on: false } }],
    lastRunAt: null,
    nextRunAt: '2026-12-04T12:30:00.000Z',
  });
  const stream = readEvents(`${home.app.base}${API}/events`);
  t.after(() => stream.close());
  await stream.opened;

  await home.pass(29 * MINUTE, 60_000);
  assert.deepEqual(home.roomPuts(), []);
  await home.pass(2 * MINUTE);
  assert.deepEqual(home.roomPuts(), [{ on: false, brightness: undefined }]);
  const after = await home.automation(id(4));
  assert.equal(after.lastRunAt, '2026-12-04T12:30:00.000Z');
  assert.equal(after.nextRunAt, '2026-12-05T12:30:00.000Z');
  assert.equal(home.logged(/Ran an automation .*automation=000000000004/).length, 1);
  assert.equal(home.logged(/Changed lights origin=automation:000000000004 group=000000000003/).length, 1);
  await until(() => stream.changes().some((c) => c.type === 'automations' && c.value?.lastRunAt));
  const sent = stream.changes().find((c) => c.type === 'automations' && c.value?.lastRunAt);
  assert.equal(sent.value.nextRunAt, '2026-12-05T12:30:00.000Z');
});

test('a run late by ten minutes after a sleep happens; one late by an hour is skipped with one log line', async (t) => {
  const home = await startHome(t);
  await home.create(offAt('07:30'));
  // The Mac sleeps from 07:20 to 07:40: the timer it had set counts only waking time.
  await home.pass(20 * MINUTE, 60_000);
  home.clock.jump(20 * MINUTE);
  await home.pass(30_000);
  assert.deepEqual(home.roomPuts(), [{ on: false, brightness: undefined }], 'woken within 30 s, it runs');
  assert.match(home.logged(/Ran an automation/)[0], /lateMs=6\d{5}/);

  await home.pass(HOUR, 60_000);
  home.clock.jump(24 * HOUR - 50 * MINUTE);
  await home.pass(MINUTE);
  assert.equal(home.roomPuts().length, 1, 'the next morning, an hour late, nothing was sent');
  assert.equal(home.logged(/Skipped a missed run/).length, 1);
  assert.equal((await home.automation(id(4))).nextRunAt, '2026-12-06T12:30:00.000Z');
});

test('a run late by many days is skipped once, however many were missed', async (t) => {
  const home = await startHome(t);
  await home.create(offAt('07:30'));
  home.clock.jump(5 * 24 * HOUR);
  await home.pass(MINUTE);
  assert.deepEqual(home.roomPuts(), []);
  assert.equal(home.logged(/Skipped a missed run/).length, 1);
});

test('a timer late by an hour still runs, and deletes itself', async (t) => {
  const home = await startHome(t);
  const timer = await home.create({
    name: 'Timer',
    when: { inMs: 20 * MINUTE },
    actions: [{ group: ROOM, set: { on: false } }],
  });
  assert.deepEqual(timer.when, { at: '2026-12-04T12:20:00.000Z' });
  assert.equal(timer.nextRunAt, '2026-12-04T12:20:00.000Z');
  home.clock.jump(80 * MINUTE);
  await home.pass(MINUTE);
  assert.deepEqual(home.roomPuts(), [{ on: false, brightness: undefined }]);
  assert.equal((await home.app.get(`${API}/automations/${id(4)}`)).status, 404);
});

test('a run due while the server was stopped happens after a restart if within 15 minutes', async (t) => {
  for (const [late, runs] of [
    [10 * MINUTE, true],
    [HOUR, false],
  ]) {
    const clock = new FakeClock(toronto('2026-12-04 07:00'));
    const first = await startHome(t, { clock });
    await first.create(offAt('07:30'));
    await first.pass(MINUTE);
    await first.app.stop();
    clock.advance(29 * MINUTE + late);
    const second = await startHome(t, { clock, bridge: first.bridge, dataDir: first.dataDir, home: null });
    await second.pass(5000);
    assert.equal(second.roomPuts().length, runs ? 1 : 0, `late by ${late / MINUTE} min`);
    assert.equal(second.logged(/Skipped a missed run/).length, runs ? 0 : 1);
  }
});

test('an automation saved at 08:00 for 07:00 first runs tomorrow, also across a restart', async (t) => {
  const clock = new FakeClock(toronto('2026-12-04 08:00'));
  const first = await startHome(t, { clock });
  const created = await first.create(offAt('07:00'));
  assert.equal(created.nextRunAt, '2026-12-05T12:00:00.000Z');
  await first.pass(MINUTE);
  await first.app.stop();
  const second = await startHome(t, { clock, bridge: first.bridge, dataDir: first.dataDir, home: null });
  await second.pass(5000);
  assert.deepEqual(second.roomPuts(), []);
  assert.equal((await second.automation(id(4))).nextRunAt, '2026-12-05T12:00:00.000Z');
});

test('a crash during a run does not repeat it, and a timer recorded as run is deleted without running', async (t) => {
  const clock = new FakeClock(toronto('2026-12-04 07:00'));
  const first = await startHome(t, { clock });
  await first.create(offAt('07:30'));
  await first.create({
    name: 'Timer',
    when: { at: '2026-12-04T12:30:01Z' },
    actions: [{ device: id(1), set: { on: true, brightness: 20 } }],
  });
  await first.pass(29 * MINUTE, 60_000);
  // Exactly at 07:30 the runs start; what is on disk then is what a crash would leave.
  const before = first.bridge.puts.length;
  clock.advance(MINUTE + 1000);
  await until(() => first.bridge.puts.length === before + 2);
  assert.equal(first.bridge.puts.length, before + 2, JSON.stringify(first.bridge.puts.slice(before)));
  const crashed = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(crashed, { recursive: true, force: true }));
  fs.cpSync(first.dataDir, crashed, { recursive: true });
  await first.app.stop();

  const second = await startHome(t, { clock, bridge: first.bridge, dataDir: crashed, home: null });
  await second.pass(5000);
  assert.deepEqual(second.logged(/Ran an automation|Changed lights/), [], 'nothing ran again');
  assert.equal(second.logged(/Deleted a timer that ran before a restart/).length, 1);
  assert.deepEqual(
    (await second.app.get(`${API}/automations`)).body.automations.map((a) => a.name),
    ['Off at 07:30'],
  );
});

test('across the autumn clock change a 01:30 automation runs once', async (t) => {
  const home = await startHome(t, { start: toronto('2027-11-07 00:00', 4) });
  await home.create(offAt('01:30'));
  await home.pass(3 * HOUR, 60_000);
  assert.equal(home.roomPuts().length, 1);
  assert.equal(home.logged(/Ran an automation/).length, 1);
});

test('on spring-forward day 02:30 and 03:30 are due together and run in the order of their times', async (t) => {
  const home = await startHome(t, { start: toronto('2027-03-14 01:00') });
  await home.create({ ...offAt('03:30'), name: 'Late', actions: [{ group: ROOM, set: { brightness: 30 } }] });
  await home.create({
    ...offAt('02:30'),
    name: 'Early',
    actions: [{ group: ROOM, set: { brightness: 20 } }],
  });
  await home.pass(2 * HOUR, 60_000);
  assert.deepEqual(
    home.logged(/Ran an automation/).map((line) => line.match(/name=(\w+)/)[1]),
    ['Early', 'Late'],
  );
  assert.deepEqual(
    home.roomPuts().map((put) => put.brightness),
    [20, 30],
  );
});

test('guards: "dark" stops a run in daylight, "between" outside its hours, each with a log line', async (t) => {
  const home = await startHome(t);
  await home.app.patch(`${API}/home`, { latitude: 43.65, longitude: -79.38 });
  // Sunrise in Toronto on 4 December is 07:34: 07:20 is dark, 07:50 is not.
  await home.create(offAt('07:20', { name: 'Dark', onlyIf: { dark: true } }));
  await home.create(offAt('07:50', { name: 'Light', onlyIf: { dark: true } }));
  await home.create(offAt('08:00', { name: 'Evening', onlyIf: { after: '17:00', before: '23:00' } }));
  await home.pass(HOUR + MINUTE, 60_000);
  assert.deepEqual(
    home.logged(/Ran an automation/).map((line) => line.match(/name=(\w+)/)[1]),
    ['Dark'],
  );
  assert.equal(home.logged(/Did not run: its condition was not met .*name=Light guard=dark/).length, 1);
  assert.equal(home.logged(/Did not run: its condition was not met .*name=Evening guard=between/).length, 1);
  assert.equal((await home.automation(id(5))).nextRunAt, '2026-12-05T12:50:00.000Z');
});

test('a run due while every light is unreachable lands once when one comes back', async (t) => {
  const home = await startHome(t);
  await home.create(offAt('07:30'));
  home.bridge.setReachable(1, false);
  home.bridge.setReachable(2, false);
  await home.pass(31 * MINUTE, 60_000);
  assert.deepEqual(home.roomPuts(), []);
  assert.equal(home.logged(/waits for its lights/).length, 1);
  assert.equal((await home.automation(id(4))).nextRunAt, '2026-12-04T12:30:00.000Z', 'still waiting');
  await home.pass(5 * MINUTE, 60_000);
  assert.equal(home.logged(/waits for its lights/).length, 1, 'one warning while it waits');

  const offs = () => home.bridge.puts.filter((put) => put.body.on?.on === false).length;
  assert.equal(offs(), 0);
  home.bridge.setReachable(1, true);
  await home.pass(5000);
  assert.equal(offs(), 1, 'the light that came back was switched off');
  assert.equal(home.logged(/Ran an automation that waited for its lights/).length, 1);
  home.bridge.setReachable(2, true);
  await home.pass(5000);
  assert.equal(offs(), 1, 'it landed once');
});

test('a run that throws does not stop the scheduler', async (t) => {
  const home = await startHome(t);
  await home.create(offAt('07:30'));
  await home.create(offAt('07:40', { name: 'Later' }));
  const run = home.app.app.engine.run.bind(home.app.app.engine);
  let calls = 0;
  home.app.app.engine.run = async (...args) => {
    if (calls++ === 0) throw new Error('boom');
    return run(...args);
  };
  await home.pass(45 * MINUTE, 60_000);
  assert.equal(home.logged(/An automation failed/).length, 1);
  assert.deepEqual(home.roomPuts(), [{ on: false, brightness: undefined }]);
});

test('a wake-up runs its long fade, and a disabled automation does not run', async (t) => {
  const home = await startHome(t);
  await home.create({
    name: 'Wake up',
    when: { time: '07:10', days: ['fri'] },
    actions: [
      { group: ROOM, set: { on: true, brightness: 1, kelvin: 2200 } },
      { group: ROOM, set: { brightness: 100, kelvin: 4000, transitionMs: 1_800_000 } },
    ],
  });
  await home.create(offAt('07:05', { enabled: false }));
  assert.equal((await home.automation(id(5))).nextRunAt, null);
  await home.pass(10 * MINUTE, 60_000);
  await home.pass(20 * MINUTE, 500);
  const light = (await home.app.get(`${API}/devices/${id(1)}`)).body.state;
  assert.equal(home.roomPuts()[0].brightness, 1, 'first on at 1 %');
  assert.ok(light.brightness > 50 && light.brightness < 100, `two thirds of the way: ${light.brightness}`);
  assert.equal(home.logged(/Ran an automation .*Off at 07:05/).length, 0);
});

test('saving, switching off and deleting automations, and a delete refused while one is used', async (t) => {
  const home = await startHome(t);
  const created = await home.create(offAt('22:00'));
  const off = await home.app.patch(`${API}/automations/${created.id}`, { enabled: false });
  assert.deepEqual([off.status, off.body.enabled, off.body.nextRunAt], [200, false, null]);
  const renamed = await home.app.patch(`${API}/automations/${created.id}`, { name: 'Bedtime', onlyIf: null });
  assert.equal(renamed.body.name, 'Bedtime');
  const bad = await home.app.patch(`${API}/automations/${created.id}`, { when: { time: '25:00' } });
  assert.deepEqual([bad.status, bad.body.error.field], [400, 'when.time']);
  const badAction = await home.app.post(`${API}/automations`, {
    ...offAt('22:00'),
    actions: [{ group: ROOM, set: { brightness: 0 } }],
  });
  assert.deepEqual([badAction.status, badAction.body.error.field], [400, 'actions[0].set.brightness']);
  const noGroup = await home.app.post(`${API}/automations`, {
    ...offAt('22:00'),
    actions: [{ group: 'nope', set: { on: false } }],
  });
  assert.equal(noGroup.status, 404);

  const refused = await home.app.delete(`${API}/groups/${ROOM}`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /"Bedtime" uses this/);
  assert.equal((await home.app.delete(`${API}/automations/${created.id}`)).status, 204);
  assert.equal((await home.app.get(`${API}/automations/${created.id}`)).status, 404);
  assert.equal((await home.app.delete(`${API}/groups/${ROOM}`)).status, 204);
});

test('home tells today’s sunrise and sunset, and is sent again at local midnight', async (t) => {
  const home = await startHome(t, { start: toronto('2026-12-04 23:58') });
  await home.app.patch(`${API}/home`, { latitude: 43.65, longitude: -79.38 });
  const today = (await home.app.get(`${API}/home`)).body;
  assert.equal(today.sunriseAt.slice(0, 16), '2026-12-04T12:34');
  assert.equal(today.sunsetAt.slice(0, 16), '2026-12-04T21:40');
  const stream = readEvents(`${home.app.base}${API}/events`);
  t.after(() => stream.close());
  await stream.opened;
  await home.pass(3 * MINUTE, 10_000);
  await until(() => stream.changes().some((c) => c.type === 'home'));
  const sent = stream.changes().find((c) => c.type === 'home');
  assert.equal(sent.value.sunriseAt.slice(0, 10), '2026-12-05');
});
