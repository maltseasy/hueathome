import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeviceHub } from '../../src/device-hub.js';
import { Logger } from '../../src/logger.js';

const driver = (id, listing) => ({
  id,
  name: id,
  status: () => ({ configured: true }),
  list: async () => listing,
});

test('one driver listing things without a proper name does not cost the other drivers their lights', async () => {
  const careless = driver('careless', {
    devices: [{ id: '1' }, { id: '2', name: 7 }],
    groups: [{ id: '1' }, { id: '2', name: null }],
  });
  const proper = driver('proper', {
    devices: [{ id: '1', name: 'Lamp' }],
    groups: [{ id: '1', name: 'Bedroom' }],
  });
  const hub = new DeviceHub({ drivers: [careless, proper], logger: new Logger({ write() {} }) });

  const snapshot = await hub.state();

  assert.equal(snapshot.devices.length, 3);
  assert.equal(snapshot.groups.length, 3);
  assert.ok(snapshot.devices.some((device) => device.name === 'Lamp'));
  assert.ok(snapshot.groups.some((group) => group.name === 'Bedroom'));
});
