import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esphomeDriver } from '../src/drivers/esphome.js';
import { fakeBoard, until, wait } from './fakes.js';

const log = { info() {}, warn() {}, debug() {} };

test("a board's light shows in percent, and changes go out in the board's own scale", async (t) => {
  const board = await fakeBoard();
  const config = { esphome: { boards: [{ host: board.host }] } };
  const driver = esphomeDriver({ config, save() {}, log });
  let seen;
  await driver.start(
    (sightings) => ([seen] = sightings),
    () => {},
  );
  t.after(() => (driver.stop(), board.close()));
  await until(() => seen?.reachable);
  assert.deepEqual(
    [seen.name, seen.address, seen.capabilities.brightness.max, seen.state],
    ['Shelf strip', 'esphome:shelf/light/Shelf strip', 100, { on: true, brightness: 60 }],
  );
  await driver.set(seen.nativeId, { brightness: 40, transitionMs: 400 });
  await driver.set(seen.nativeId, { on: false });
  assert.deepEqual(board.got, [
    'POST /light/Shelf%20strip/turn_on?brightness=102&transition=0.4',
    'POST /light/Shelf%20strip/turn_off',
  ]);
  await until(() => seen.state.on === false);
  assert.deepEqual([seen.state.brightness, driver.status().status], [40, 'ok']);
});

test('a board whose connection stalls is asked again before it is called away', async (t) => {
  const board = await fakeBoard(); // pings once on each connection, then never again
  const config = { esphome: { boards: [{ host: board.host }] } };
  const driver = esphomeDriver({ config, save() {}, log, pingMs: 60 });
  const reachable = [];
  await driver.start(
    ([light]) => reachable.push(light.reachable),
    () => {},
  );
  t.after(() => (driver.stop(), board.close()));
  await until(() => reachable.at(-1));
  const before = reachable.length;
  await wait(60 * 12);
  assert.ok(!reachable.slice(before).includes(false), 'it was called away while it was there');
  await board.close();
  await until(() => reachable.at(-1) === false); // and one that is gone still is
});

test('a board that goes away while its stream had stalled says what it was last told, not what it said before', async (t) => {
  const board = await fakeBoard();
  const config = { esphome: { boards: [{ host: board.host }] } };
  const driver = esphomeDriver({ config, save() {}, log, pingMs: 60 });
  let seen;
  await driver.start(
    (sightings) => ([seen] = sightings),
    () => {},
  );
  t.after(() => (driver.stop(), board.close()));
  await until(() => seen?.reachable);
  board.stalled = true;
  await driver.set(seen.nativeId, { brightness: 40 });
  await board.close();
  await until(() => seen.reachable === false);
  assert.deepEqual(seen.state, { on: true, brightness: 40 });
});

test("taking one light off a board keeps the board's other lights, and that one stays off the list", async (t) => {
  const board = await fakeBoard(['Strip', 'Lamp']);
  const config = { esphome: { boards: [{ host: board.host }] } };
  const lights = (driver) => {
    const seen = new Map();
    driver.start(
      (sightings) => (seen.clear(), sightings.forEach((each) => seen.set(each.name, each))),
      () => {},
    );
    return seen;
  };
  const driver = esphomeDriver({ config, save() {}, log });
  const seen = lights(driver);
  t.after(() => (driver.stop(), board.close()));
  await until(() => seen.size === 2 && seen.get('Lamp').reachable);
  await driver.remove(`${board.host}/light/Strip`);
  await driver.set(`${board.host}/light/Lamp`, { on: false });
  await until(() => seen.get('Lamp').state.on === false);
  assert.deepEqual([...seen.keys()], ['Lamp']);
  // After a restart too.
  const again = esphomeDriver({ config, save() {}, log });
  const later = lights(again);
  t.after(() => again.stop());
  await until(() => later.get('Lamp')?.reachable);
  await wait(100);
  assert.deepEqual([...later.keys()], ['Lamp']);
});
