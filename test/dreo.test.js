import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DreoDevice } from '@mehrwiedu/dreo-api';
import { dreoDriver } from '../src/drivers/dreo.js';
import { startApp, stubDriver, until } from './fakes.js';

/** A signed-in account with one HM311S: the library's own device, its commands kept instead of sent to Dreo. */
function fakeAccount() {
  const sent = [];
  const socket = { sendCommandParams: async (_sn, params) => (sent.push(params), { reported: params }) };
  const raw = { poweron: false, mode: 1, rhautolevel: 45, rhsleeplevel: 55, foglevel: 2, rh: 38, wrong: 0 };
  const model = { sn: 'SN1', deviceName: 'Humidifier', model: 'DR-HHM001S' };
  const device = new DreoDevice(model, socket, new Map(), { ...raw, connected: true });
  const mixed = () =>
    Object.fromEntries(Object.entries(device.state.raw).map(([key, state]) => [key, { state }]));
  const client = {
    getDevices: () => [device],
    getDevice: (sn) => (sn === device.sn ? device : undefined),
    getDeviceState: async () => ({ data: { mixed: mixed() } }),
    onDeviceStateChanged() {},
    onDeviceDiscovered() {},
    disconnect() {},
  };
  return { sent, client };
}

test("a humidifier's mode and target go out under Dreo's own keys, and the password is never logged", async (t) => {
  const { sent, client } = fakeAccount();
  const lines = [];
  const log = Object.fromEntries(['info', 'warn', 'debug'].map((level) => [level, (...a) => lines.push(a)]));
  const config = { dreo: { email: 'me@example.org', password: 'pw-not-in-logs' } };
  const driver = dreoDriver({ config, save() {}, log, login: async () => client });
  let seen;
  await driver.start(
    ([humidifier]) => (seen = humidifier),
    () => {},
  );
  t.after(() => driver.stop());
  await until(() => seen?.reachable);
  assert.deepEqual(seen.state, {
    on: false,
    mode: 'auto',
    targetHumidity: 45,
    mist: 2,
    humidity: 38,
    tankEmpty: false,
  });
  await driver.set('SN1', { on: true, mode: 'sleep', targetHumidity: 50 });
  assert.deepEqual(sent, [{ poweron: true }, { mode: 2 }, { rhsleeplevel: 50 }]);
  await assert.rejects(driver.set('SN1', { mist: 3 }), { statusCode: 409 }); // mist is for Manual only
  assert.ok(!JSON.stringify(lines).includes('pw-not-in-logs'));
});

test("a room's power never switches the humidifier in it", async (t) => {
  const dreo = stubDriver('dreo');
  const { api, act, device } = await startApp(t, { extraDrivers: [dreo] });
  dreo.report([
    {
      nativeId: 'SN1',
      name: 'Humidifier',
      kind: 'humidifier',
      parent: null,
      reachable: true,
      capabilities: { on: { type: 'boolean' } },
      state: { on: true },
    },
  ]);
  const ids = [(await device('Humidifier')).id, (await device('Desk lamp')).id];
  const room = (await api('POST', '/groups', { name: 'Bedroom', deviceIds: ids })).body;
  await act({ group: room.id, set: { on: false } }, { group: 'all', set: { on: false } });
  assert.deepEqual(dreo.sets, []);
  await act({ device: ids[0], set: { on: false } }); // by itself it still switches
  assert.deepEqual(dreo.sets, [{ nativeId: 'SN1', change: { on: false } }]);
});
