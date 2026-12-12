import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { aranetDriver } from '../src/drivers/aranet.js';
import { until } from './fakes.js';

const log = { info() {}, warn() {}, debug() {} };
/** What a real Aranet4 broadcast, with Smart Home integration on: 511 ppm, 22.4 °C, 28 %, 1004.1 hPa, 59 %. */
const SHARING = '020721070002000c0101ff01c00139271c3b012c01240082';
/** The same sensor with Smart Home integration off: no readings. */
const SILENT = '020701070002000c';

test('an added Aranet4 shows the readings it broadcasts, and goes away when it is no longer heard', async (t) => {
  const bluetooth = Object.assign(new EventEmitter(), { scans: [], stop() {} });
  bluetooth.startScanningAsync = async (...args) => bluetooth.scans.push(args);
  const config = {};
  const driver = aranetDriver({ config, save() {}, log, bluetooth, awayMs: 300 });
  const seen = [];
  await driver.start(
    (sightings) => seen.push(...sightings),
    () => {},
  );
  t.after(() => driver.stop());
  const broadcast = (name, hex) =>
    bluetooth.emit('discover', {
      advertisement: { localName: name, manufacturerData: Buffer.from(hex, 'hex') },
    });

  assert.equal(driver.status().actions.length, 0, 'nothing to add before Bluetooth is on');
  bluetooth.emit('stateChange', 'poweredOn');
  assert.deepEqual([bluetooth.scans, driver.status().status], [[[['fce0'], true]], 'setup']);
  broadcast('Aranet4 08C42', SHARING);
  assert.equal(seen.length, 0, 'one heard is not shown before it is added');
  await driver.actions.add();
  assert.deepEqual(config.aranet.sensors, [{ name: 'Aranet4 08C42' }]);
  assert.deepEqual(
    [seen[0].kind, seen[0].reachable, seen[0].state],
    ['sensor', true, { co2: 511, temperature: 22.4, humidity: 28, pressure: 1004.1, battery: 59 }],
  );
  // Added again, it is in range: never "none in range".
  await assert.rejects(driver.actions.add(), /Already added: Aranet4 08C42\. No other Aranet4 is in range/);
  broadcast('Aranet4 1A2B3', SILENT); // a neighbour's, say
  await assert.rejects(driver.actions.add(), /Aranet4 1A2B3 is in range but shares no readings/);
  // Silent for longer than it ever is between broadcasts.
  await until(() => seen.at(-1).reachable === false);
  assert.equal(driver.status().status, 'unreachable');
});
