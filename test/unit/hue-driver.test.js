import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HueDriver } from '../../src/drivers/hue/hue-driver.js';
import { Logger } from '../../src/logger.js';
import { FakeClock } from '../support/fake-clock.js';

const LIGHTS = {
  1: {
    name: 'Desk',
    uniqueid: '00:17:88:01:00:00:00:01-0b',
    state: { on: false, bri: 254, reachable: true },
  },
};

/** A paired bridge connection whose GET /lights answers only when the test says so. */
function heldBridge() {
  const held = [];
  return {
    held,
    pairing: { ip: '10.0.0.2', username: 'key', bridgeId: 'x' },
    close() {},
    request(path, method = 'GET') {
      if (path === '/lights' && method === 'GET') return new Promise((resolve) => held.push(resolve));
      if (path === '/groups') return Promise.resolve({});
      return Promise.resolve([{ success: {} }]);
    },
  };
}

test('a read that was under way when a command went out does not report that light', async () => {
  const clock = new FakeClock();
  const bridge = heldBridge();
  const driver = new HueDriver({ bridge, clock, logger: new Logger({ write() {} }) });
  const seen = [];
  driver.on('device', (device) => seen.push(device.state.on));

  const reading = driver.poll();
  await driver.set(['1'], { on: true });
  bridge.held.shift()(LIGHTS);
  await reading;
  assert.deepEqual(seen, [], 'the read may hold the light as it was before the command');

  clock.advance(3000);
  bridge.held.shift()(LIGHTS);
  await driver.poll();
  assert.deepEqual(seen, [false], 'a later read is believed');
});

test('it reads the bridge every three seconds until stopped', async () => {
  const clock = new FakeClock();
  const bridge = heldBridge();
  const driver = new HueDriver({ bridge, clock, logger: new Logger({ write() {} }) });
  await driver.start();
  assert.equal(bridge.held.length, 1);
  bridge.held.shift()(LIGHTS);
  await driver.poll();
  clock.advance(2999);
  assert.equal(bridge.held.length, 0);
  clock.advance(1);
  assert.equal(bridge.held.length, 1);
  bridge.held.shift()(LIGHTS);
  await driver.stop();
  assert.equal(clock.pending, 0);
});
