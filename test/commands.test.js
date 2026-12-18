import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp, stubDriver, until, wait } from './fakes.js';

/** A Zigbee bulb that answers each command only when the test says, and reports what it then shows first,
 *  as Zigbee2MQTT does. It takes a white in mireds: 6500 K comes back as 6494 K. */
async function slowBulb(t) {
  const stub = stubDriver('zigbee');
  const capabilities = {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100 },
    kelvin: { type: 'number', min: 2000, max: 6500 },
  };
  const light = { on: false, brightness: 80, kelvin: 3000 };
  const waiting = [];
  const tell = () =>
    stub.report([
      {
        nativeId: 'z1',
        name: 'Slow bulb',
        kind: 'light',
        reachable: true,
        capabilities,
        state: { ...light },
      },
    ]);
  stub.start = async (report) => ((stub.report = report), tell());
  stub.set = (nativeId, change) => {
    stub.sets.push(change);
    return new Promise((resolve) =>
      waiting.push(() => {
        const { transitionMs: _transitionMs, ...took } = change;
        if (took.kelvin) took.kelvin = Math.round(1e6 / Math.round(1e6 / took.kelvin));
        Object.assign(light, took);
        tell();
        resolve();
      }),
    );
  };
  /** Answers the command on its way, once it is. */
  const answer = async () => (await until(() => waiting.length), waiting.shift()());
  const app = await startApp(t, { extraDrivers: [stub] });
  const bulb = await until(() => app.device('Slow bulb'));
  return { ...app, stub, light, bulb, answer };
}

test('a level right after a switch-on reaches the light still switching on, and one after a switch-off does not switch it back on', async (t) => {
  const { act, api, device, bridge, stub, light, bulb, answer } = await slowBulb(t);
  const desk = await device('Desk lamp'); // on already: the room counts as on at once
  const room = (await api('POST', '/groups', { name: 'Bedroom', deviceIds: [bulb.id, desk.id] })).body;
  const on = act({ group: room.id, set: { on: true } });
  await until(() => stub.sets.length);
  const dim = act({ group: room.id, set: { brightness: 30 } });
  await until(() => bridge.puts.some((put) => put.body.dimming?.brightness === 30));
  await answer();
  await answer();
  assert.deepEqual([(await on).body.results.length, (await dim).body.results.length], [2, 2]);
  assert.deepEqual(stub.sets, [{ on: true }, { brightness: 30 }]);

  const off = act({ device: bulb.id, set: { on: false } });
  await until(() => stub.sets.length === 3);
  const level = await act({ device: bulb.id, set: { brightness: 60 } });
  assert.deepEqual([level.status, level.body.error?.code], [409, 'device_off']);
  const roomLevel = (await act({ group: room.id, set: { brightness: 50 } })).body.results;
  assert.deepEqual(
    roomLevel.map((result) => result.device),
    [desk.id],
  );
  await answer();
  await off;
  assert.deepEqual([stub.sets.length, light.on], [3, false]);
});

test("a room's level goes only to its lights that answer; its power goes to all of them", async (t) => {
  const { act, device, bridge } = await startApp(t);
  bridge.push({ id: 'zigbee-light-3', type: 'zigbee_connectivity', status: 'connectivity_issue' });
  await until(async () => !(await device('Shelf')).reachable);
  await act({ group: 'all', set: { brightness: 40 } });
  assert.deepEqual(
    bridge.puts.map((put) => put.id),
    ['light-1'],
  );
  await act({ group: 'all', set: { on: false } });
  assert.deepEqual(bridge.puts.map((put) => put.id).sort(), ['light-1', 'light-1', 'light-2', 'light-3']);
});

test('a slow command is no change made elsewhere, and the light shows what it reported it took', async (t) => {
  const { act, api, bulb, answer } = await slowBulb(t);
  const done = act({ device: bulb.id, set: { on: true, kelvin: 6500 } });
  await wait(3300); // longer than a command is given to settle
  await answer();
  await done;
  const { history } = (await api('GET', `/history?device=${bulb.id}`)).body;
  assert.deepEqual(
    history.map(({ what }) => what),
    ['command'],
  );
  const { state } = (await api('GET', '/state')).body.devices.find((each) => each.id === bulb.id);
  assert.equal(state.kelvin, 6494);
});
