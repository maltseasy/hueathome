import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Animator } from '../../src/animator.js';
import { DeviceHub } from '../../src/device-hub.js';
import { JsonFile } from '../../src/json-file.js';
import { Logger } from '../../src/logger.js';
import { Store } from '../../src/store.js';
import { FakeClock } from '../support/fake-clock.js';
import { FakeDriver, sighting } from '../support/fake-driver.js';
import { counterIds } from '../support/test-app.js';

const COLOUR = {
  on: { type: 'boolean' },
  brightness: { type: 'number', min: 1, max: 100, unit: '%' },
  color: { type: 'color' },
};
const LOOP = { colors: ['#ff0000', '#00ff00', '#0000ff'], periodMs: 5000 };

/**
 * An animator over a hub with fake drivers, each reporting `count` colour lights that are on.
 * Frames are recorded in `frames` as {integration, device, change, at} instead of being sent.
 */
async function setUp(t, drivers, count = 4) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-animator-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = new FakeClock();
  const store = new Store({ file: new JsonFile({ file: path.join(dir, 'home.json'), clock }) });
  const logger = new Logger({ write: () => {} });
  const hub = new DeviceHub({ drivers, store, clock, newId: counterIds(), logger });
  await hub.start();
  for (const driver of drivers) {
    driver.report(
      ...Array.from({ length: count }, (_, i) =>
        sighting(`${driver.id}${i}`, {
          capabilities: COLOUR,
          state: { on: true, brightness: 50, color: '#ffffff' },
        }),
      ),
    );
  }
  const animator = new Animator({ hub, store, clock, logger });
  const frames = [];
  animator.attach(async (device, change) => {
    frames.push({ integration: hub.device(device).integration, device, change, at: clock.now() });
  });
  t.after(() => animator.stop());
  const loopAll = () => {
    for (const device of hub.devices()) animator.claim(device, { loop: LOOP }, 'api');
  };
  return { clock, hub, animator, frames, loopAll };
}

test('each driver is sent no more frames a second than its commandsPerSecond, counting what each costs', async (t) => {
  const hue = new FakeDriver({ id: 'hue' });
  hue.commandsPerSecond = 5;
  const lamp = new FakeDriver({ id: 'lamp' });
  lamp.commandsPerSecond = 2;
  lamp.sends = 2;
  const { clock, frames, loopAll } = await setUp(t, [hue, lamp], 6);
  loopAll();
  clock.advance(60_000);
  for (const [integration, perSecond, cost] of [
    ['hue', 5, 1],
    ['lamp', 2, 2],
  ]) {
    const sent = frames.filter((frame) => frame.integration === integration);
    for (let from = 0; from < 60_000; from += 100) {
      const start = clock.now() - 60_000 + from;
      const spent = sent.filter((f) => f.at >= start && f.at < start + 1000).length * cost;
      assert.ok(spent <= perSecond, `${integration}: ${spent} commands in one second`);
    }
    assert.ok(sent.length * cost >= 60 * perSecond * 0.9, `${integration} uses its budget: ${sent.length}`);
    assert.equal(new Set(sent.map((f) => f.device)).size, 6, `${integration}: every light gets its turn`);
  }
});

test("no frame is handed to a driver while it is busy, so a person's command never waits behind one", async (t) => {
  const hue = new FakeDriver({ id: 'hue' });
  const { clock, frames, loopAll } = await setUp(t, [hue]);
  loopAll();
  hue.waiting = true;
  clock.advance(10_000);
  assert.deepEqual(frames, []);
  hue.waiting = false;
  clock.advance(1000);
  assert.ok(frames.length > 0);
});

test('a light that is off or unreachable gets no frames, and a lamp that fades is sent the next step ahead', async (t) => {
  const hue = new FakeDriver({ id: 'hue' });
  const { clock, frames, loopAll } = await setUp(t, [hue], 1);
  loopAll();
  clock.advance(10_000);
  assert.ok(frames.length >= 3);
  assert.ok(
    frames.every(
      (f) => Object.keys(f.change).join() === 'color,transitionMs' && f.change.transitionMs === 1000,
    ),
  );
  hue.report(
    sighting('hue0', { capabilities: COLOUR, state: { on: true, color: '#ffffff' }, reachable: false }),
  );
  const paused = frames.length;
  clock.advance(5000);
  assert.equal(frames.length, paused, 'unreachable pauses');
  hue.report(sighting('hue0', { capabilities: COLOUR, state: { on: false, color: '#ffffff' } }));
  clock.advance(5000);
  assert.equal(frames.length, paused, 'off ends it');
});
