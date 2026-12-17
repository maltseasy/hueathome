import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DreoClient, DreoDevice } from '@mehrwiedu/dreo-api';
import { dreoDriver } from '../src/drivers/dreo.js';
import { startApp, stubDriver, until } from './fakes.js';

/** A signed-in account with one HM311S: the library's own device, its commands kept instead of sent to Dreo. */
function fakeAccount(modelCode = 'DR-HHM001S') {
  const sent = [];
  const socket = { sendCommandParams: async (_sn, params) => (sent.push(params), { reported: params }) };
  const raw = { poweron: false, mode: 1, rhautolevel: 45, rhsleeplevel: 55, foglevel: 2, rh: 38, wrong: 0 };
  const model = { sn: 'SN1', deviceName: 'Humidifier', model: modelCode };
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
    mist: null, // outside Manual the humidifier sets its own mist all the time: that is no state of ours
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

test("a North American account is served by Dreo's us servers, not by a name built from its region", async (t) => {
  const hosts = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    hosts.push(new URL(url).host);
    // Dreo answers a sign-in with the account's region as "NA"; anything after it fails here, before a socket.
    if (hosts.length === 1) return Response.json({ code: 0, data: { access_token: 't', region: 'NA' } });
    return new Response('', { status: 503 });
  });
  await assert.rejects(DreoClient.login({ email: 'e', password: 'p', region: 'us' }));
  assert.deepEqual([...new Set(hosts)], ['app-api-us.dreo-tech.com']);
});

test('a wrong password reads as refused, with what Dreo said', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 100021, msg: 'Incorrect account or password' }),
  );
  await assert.rejects(DreoClient.login({ email: 'e', password: 'p', region: 'us' }), {
    message: 'Dreo login failed: Incorrect account or password',
  });
});

test("the HM311S's second generation is a humidifier and takes the same commands", async (t) => {
  const { sent, client } = fakeAccount('DR-HHM021S');
  const log = { info() {}, warn() {}, debug() {} };
  const driver = dreoDriver({
    config: { dreo: { email: 'e', password: 'p' } },
    save() {},
    log,
    login: async () => client,
  });
  let seen = [];
  await driver.start(
    (devices) => (seen = devices),
    () => {},
  );
  t.after(() => driver.stop()); // also when an assertion fails: its timer would keep the run from ending
  await until(() => seen.length === 1);
  assert.equal(seen[0].kind, 'humidifier');
  await driver.set('SN1', { on: true, mode: 'manual', mist: 3 });
  assert.deepEqual(sent, [{ poweron: true }, { mode: 0 }, { foglevel: 3 }]);
});
