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
