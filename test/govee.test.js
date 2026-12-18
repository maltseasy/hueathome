import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frame, goveeDriver } from '../src/drivers/govee.js';
import { fakeLamp, until } from './fakes.js';

const LAMP = 'AA:BB:CC:DD:EE:FF:00:11';
const log = { info() {}, warn() {} };

/** The driver with a fake lamp it has just found; `seen` holds the latest report of each device by name. */
async function foundLamp(t) {
  const lamp = await fakeLamp();
  const config = {};
  const saved = []; // what the file holds after each save: lowdb writes the data as it is when asked
  const save = () => saved.push(JSON.parse(JSON.stringify(config)));
  const driver = goveeDriver({ config, save, log, net: lamp.net });
  const seen = {};
  await driver.start(
    (sightings) => sightings.forEach((each) => (seen[each.name] = each)),
    () => {},
  );
  t.after(() => (driver.stop(), lamp.close()));
  await driver.actions.scan({});
  await until(() => seen['Floor lamp']?.reachable);
  return { lamp, driver, seen, config, saved };
}

test('a frame is 20 bytes ending in the XOR of the rest', () => {
  const bytes = [...Buffer.from(frame(0x30, 0x01, 0x01), 'base64')];
  assert.deepEqual(
    [bytes.length, ...bytes.slice(0, 4), bytes[19]],
    [20, 0x33, 0x30, 0x01, 0x01, 0x33 ^ 0x30],
  );
});

test('looking for lamps finds the floor lamp with its three parts, as the lamp reports itself', async (t) => {
  const { seen, driver, config, saved } = await foundLamp(t);
  assert.deepEqual(Object.keys(seen), [
    'Floor lamp',
    'Floor lamp ripple',
    'Floor lamp ring',
    'Floor lamp lower light',
  ]);
  assert.deepEqual([seen['Floor lamp'].state.on, seen['Floor lamp'].state.brightness], [true, 70]);
  assert.deepEqual(
    [seen['Floor lamp ring'].parent, seen['Floor lamp ring'].nativeId],
    [LAMP, `${LAMP}/ring`],
  );
  assert.equal(driver.status().status, 'ok');
  assert.equal(config.govee.lamps[0].ip, '127.0.0.1');
  // Saved with its address: a lamp found by its address alone is polled there after a restart.
  assert.equal(saved.at(-1).govee.lamps[0].ip, '127.0.0.1');
});

test('a colour sent to a part does not hide that the lamp was switched off at its button', async (t) => {
  const { lamp, driver, seen } = await foundLamp(t);
  await driver.set(`${LAMP}/ring`, { color: '#ff0000' }); // as a step of a scene that moves sends it
  lamp.status.onOff = 0;
  await driver.actions.scan({}); // it is asked what it shows
  await until(() => seen['Floor lamp'].state.on === false, 2000);
});

test('lighting the ripple as the third part drops the lower light, then sends all the ripple shows', async (t) => {
  const { lamp, driver, seen } = await foundLamp(t);
  await driver.set(`${LAMP}/ripple`, { on: true, color: '#ff0000', brightness: 40 });
  await until(() => lamp.frames().length === 6);
  assert.deepEqual(lamp.frames(), [
    '1 1', // lamp on
    '48 3', // lower light off
    '48 1 1', // ripple on
    '5 44 1 1 255', // ripple red
    '5 44 1 2 40', // ripple brightness
    '5 44 1 3 50', // ripple speed
  ]);
  assert.deepEqual(
    [seen['Floor lamp lower light'].state.on, seen['Floor lamp ripple'].state.color],
    [false, '#ff0000'],
  );
});

test('a white for the lamp goes to its lit parts, within what the lamp can show', async (t) => {
  const { lamp, driver, seen } = await foundLamp(t);
  await driver.set(LAMP, { kelvin: 2700, brightness: 30 });
  await until(() => lamp.frames().length === 2);
  assert.deepEqual(lamp.got[0], { cmd: 'brightness', data: { value: 30 } });
  assert.deepEqual(
    lamp.frames().map((bytes) => bytes.split(' ').slice(0, 4).join(' ')),
    ['5 44 2 1', '5 44 3 1'],
  );
  assert.deepEqual(
    [seen['Floor lamp ring'].state.kelvin, seen['Floor lamp lower light'].state.kelvin],
    [2700, 2700],
  );
  await driver.set(LAMP, { effect: 'rainbow' });
  await until(() => lamp.frames().at(-1) === '5 4 3');
  assert.equal(seen['Floor lamp'].state.effect, 'rainbow');
  await driver.set(LAMP, { effect: 'christmas_carol' });
  await until(() => lamp.frames().at(-1) === '5 4 24');
});

test('a lamp that is not looked for is not taken', async (t) => {
  const lamp = await fakeLamp();
  const config = {};
  const driver = goveeDriver({ config, save() {}, log, net: lamp.net });
  await driver.start(
    () => {},
    () => {},
  );
  t.after(() => (driver.stop(), lamp.close()));
  await new Promise((resolve) => setTimeout(resolve, 400)); // the scan at start has been answered by now
  assert.deepEqual([config.govee.lamps, driver.status().status], [[], 'setup']);
});

test('the ring takes a colour per segment, a frame per colour, until one colour for all of it', async (t) => {
  const { lamp, driver, seen } = await foundLamp(t);
  const [red, blue] = ['#ff0000', '#0000ff'];
  await driver.set(`${LAMP}/ring`, { segments: [red, red, blue, blue, blue, blue, red, red] });
  await until(() => lamp.frames().length === 2);
  assert.deepEqual(lamp.frames(), ['5 44 2 1 255 0 0 0 0 195', '5 44 2 1 0 0 255 0 0 60']);
  assert.equal(seen['Floor lamp ring'].state.segments[2], blue);
  await driver.set(`${LAMP}/ring`, { color: '#00ff00' });
  await until(() => lamp.frames().length === 3);
  assert.equal(lamp.frames()[2], '5 44 2 1 0 255 0 0 0 255');
  assert.equal(seen['Floor lamp ring'].state.segments, null);
});
