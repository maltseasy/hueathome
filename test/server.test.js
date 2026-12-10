import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeBridge, startApp, stubDriver, until, wait } from './fakes.js';

const xyOf = (put) => [put.body.color.xy.x, put.body.color.xy.y];

test('lights on the bridge are listed with what they show', async (t) => {
  const { state } = await startApp(t);
  const { devices, integrations, home } = await state();
  assert.deepEqual(
    devices.map(({ name, kind, reachable, state: s }) => [
      name,
      kind,
      reachable,
      s.on,
      s.brightness,
      s.kelvin,
    ]),
    [
      ['Desk lamp', 'light', true, true, 50, null],
      ['Ceiling', 'light', true, false, 80, 2732],
      ['Shelf', 'light', true, true, 100, null],
    ],
  );
  assert.equal(devices[0].state.color, '#ff0000');
  assert.deepEqual(devices[1].capabilities.kelvin, { type: 'number', min: 2000, max: 6535, unit: 'K' });
  assert.deepEqual([integrations[0].id, integrations[0].status], ['hue', 'ok']);
  assert.match(home.version, /^\d+\.\d+\.\d+$/);
});

test('a saved light keeps its id and name, and a bulb moved to the Zigbee stick keeps them too', async (t) => {
  const saved = (id, name, nativeId, address) => ({
    id,
    name,
    kind: 'light',
    integration: 'hue',
    nativeId,
    address,
    parent: null,
    capabilities: {},
  });
  const home = {
    devices: [
      saved('aaaaaaaaaaaa', 'My desk', 'light-1', 'zigbee:0017880100000001'),
      saved('bbbbbbbbbbbb', 'Moved bulb', 'gone', 'zigbee:0017880100000003'),
    ],
    groups: [
      { id: 'cccccccccccc', name: 'Bedroom', type: 'room', deviceIds: ['aaaaaaaaaaaa', 'bbbbbbbbbbbb'] },
    ],
    runtime: { imported: ['hue'], activities: {} },
  };
  const zigbee = stubDriver();
  const { state, act, bridge } = await startApp(t, { home, extraDrivers: [zigbee] });
  const capabilities = { on: { type: 'boolean' } };
  zigbee.report([
    {
      nativeId: '0x0017880100000003',
      address: 'zigbee:0017880100000003',
      name: 'Bulb',
      kind: 'light',
      parent: null,
      reachable: true,
      capabilities,
      state: { on: true },
    },
  ]);
  bridge.push({ id: 'light-3', type: 'light', on: { on: false } }); // the bridge's stale entry speaks up
  await wait(100);
  const { devices, groups } = await state();
  assert.deepEqual(devices.map(({ id, name, integration }) => [id, name, integration]).slice(0, 2), [
    ['aaaaaaaaaaaa', 'My desk', 'hue'],
    ['bbbbbbbbbbbb', 'Moved bulb', 'zigbee'],
  ]);
  assert.equal(devices.length, 3, 'the stale bridge entry did not become a second device');
  assert.deepEqual(groups[0].deviceIds, ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']);
  await act({ device: 'bbbbbbbbbbbb', set: { on: false } });
  assert.deepEqual(zigbee.sets, [{ nativeId: '0x0017880100000003', change: { on: false } }]);
});

test('a colour, brightness and power for one light are one command to the bridge', async (t) => {
  const { act, device, bridge } = await startApp(t);
  const { id } = await device('Shelf');
  const answer = await act({
    device: id,
    set: { on: true, brightness: 60, color: '#00ff00', transitionMs: 1000 },
  });
  assert.deepEqual(answer, { status: 200, body: { results: [{ action: 0, device: id, ok: true }] } });
  assert.equal(bridge.puts.length, 1);
  const [put] = bridge.puts;
  assert.deepEqual(
    [put.id, put.body.on, put.body.dimming, put.body.dynamics],
    ['light-3', { on: true }, { brightness: 60 }, { duration: 1000 }],
  );
  assert.ok(xyOf(put)[1] > 0.6, 'green is high on the y axis');
  assert.ok(bridge.keys.every((key) => key === 'test-key'));
  const { state } = await device('Shelf');
  assert.deepEqual([state.on, state.brightness, state.kelvin, state.color], [true, 60, null, '#00ff00']);
});

test('a white outside what the light can show is sent as the nearest it can', async (t) => {
  const { act, device, bridge } = await startApp(t);
  await act({ device: (await device('Desk lamp')).id, set: { kelvin: 1000 } });
  assert.deepEqual(bridge.puts[0].body.color_temperature, { mirek: 500 });
});

test('a change to a light that is off is refused unless it says "on", and a room leaves such lights alone', async (t) => {
  const { act, api, device, bridge, state } = await startApp(t);
  const ids = (await state()).devices.map((each) => each.id);
  const refused = await act({ device: (await device('Ceiling')).id, set: { brightness: 40 } });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'device_off']);
  const room = (await api('POST', '/groups', { name: 'Bedroom', deviceIds: ids })).body;
  const { body } = await act({ group: room.id, set: { brightness: 40 } });
  assert.deepEqual(
    body.results.map((result) => result.ok),
    [true, true],
  );
  assert.deepEqual(bridge.puts.map((put) => put.id).sort(), ['light-1', 'light-3']);
  await act({ group: 'all', set: { on: false } });
  assert.equal(bridge.puts.length, 5, 'switching off goes to every light');
});

test('the event stream sends everything first, then each light as the bridge reports it', async (t) => {
  const { app, bridge } = await startApp(t);
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const stream = await fetch(`${address}/api/v1/events`);
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  const next = async (event) => {
    while (!text.includes('\n\n')) text += (await reader.read()).value;
    const [block, ...rest] = text.split('\n\n');
    text = rest.join('\n\n');
    const [, name, data] = /^event: (\w+)\ndata: (.*)$/.exec(block) ?? [];
    return name === event ? JSON.parse(data) : next(event);
  };
  const snapshot = await next('state');
  assert.deepEqual(Object.keys(snapshot), [
    'home',
    'integrations',
    'devices',
    'groups',
    'scenes',
    'automations',
  ]);
  bridge.push({ id: 'light-1', type: 'light', on: { on: false } });
  const change = await next('change');
  assert.deepEqual(
    [change.type, change.id, change.value.state.on],
    ['devices', snapshot.devices[0].id, false],
  );
});

test('a slider drag sends few commands, in order, and ends on the last value', async (t) => {
  const { act, device, bridge } = await startApp(t);
  const { id } = await device('Desk lamp');
  await Promise.all(Array.from({ length: 20 }, (_, i) => act({ device: id, set: { brightness: i + 1 } })));
  assert.ok(bridge.puts.length <= 3, `${bridge.puts.length} commands`);
  assert.equal(bridge.puts.at(-1).body.dimming.brightness, 20);
});

test('a scene brings back each light as it was saved, off lights included', async (t) => {
  const { act, api, device, bridge } = await startApp(t);
  const scene = (await api('POST', '/scenes', { name: 'Evening', groupId: 'all' })).body;
  const [desk, ceiling] = [await device('Desk lamp'), await device('Ceiling')];
  assert.deepEqual(scene.states[desk.id], { on: true, brightness: 50, color: '#ff0000' });
  assert.deepEqual(scene.states[ceiling.id], { on: false });
  await act({ device: desk.id, set: { on: false } }, { device: ceiling.id, set: { on: true, kelvin: 4000 } });
  bridge.puts.length = 0;
  const { body } = await act({ scene: scene.id });
  assert.equal(body.results.filter((result) => result.ok).length, 3);
  const sent = Object.fromEntries(bridge.puts.map((put) => [put.id, put.body]));
  assert.deepEqual(
    [sent['light-1'].on, sent['light-1'].dimming, sent['light-2'].on],
    [{ on: true }, { brightness: 50 }, { on: false }],
  );
  assert.ok(xyOf({ body: sent['light-1'] })[0] > 0.6, 'red again');
});

test('a loop keeps sending colours until the light is given one', async (t) => {
  const { act, device, bridge } = await startApp(t);
  const { id } = await device('Desk lamp');
  await act({ device: id, set: { loop: { colors: ['#ff0000', '#0000ff'], periodMs: 5000 } } });
  assert.deepEqual((await device('Desk lamp')).state.loop, {
    colors: ['#ff0000', '#0000ff'],
    periodMs: 5000,
  });
  await until(() => bridge.puts.length >= 2);
  assert.ok(bridge.puts.every((put) => put.body.color && put.body.dynamics.duration === 2000));
  await act({ device: id, set: { color: '#00ff00' } });
  const sent = bridge.puts.length;
  await wait(2200);
  assert.equal(bridge.puts.length, sent, 'nothing more after the loop ended');
  assert.equal((await device('Desk lamp')).state.loop, null);
});

test('a bridge that goes away is shown as unreachable, and found again when it is back', async (t) => {
  const { act, state, device, bridge } = await startApp(t);
  const port = Number(new URL(bridge.url).port);
  await bridge.close();
  await until(async () => (await state()).integrations[0].status === 'unreachable');
  assert.equal((await device('Desk lamp')).reachable, false);
  const failed = await act({ device: (await device('Desk lamp')).id, set: { on: false } });
  assert.deepEqual([failed.status, failed.body.error.code], [502, 'device_unreachable']);
  const back = await fakeBridge(undefined, port);
  t.after(() => back.close());
  await until(async () => (await state()).integrations[0].status === 'ok', 10_000);
  assert.equal((await device('Desk lamp')).reachable, true);
});

test('a page on another site cannot drive the lights', async (t) => {
  const { api, device } = await startApp(t);
  const body = { actions: [{ device: (await device('Desk lamp')).id, set: { on: false } }] };
  assert.equal((await api('POST', '/actions', body, { origin: 'https://example.com' })).status, 403);
  assert.equal((await api('GET', '/state', undefined, { host: 'lights.example.com' })).status, 403);
  assert.equal(
    (await api('POST', '/actions', body, { host: 'lights.local:8787', origin: 'http://lights.local:8787' }))
      .status,
    200,
  );
  assert.equal(
    (await api('POST', '/actions', { actions: [{ device: 'x', set: { brightness: 500 } }] })).status,
    400,
  );
});

test('a light is in one room at most, and a removed room takes its scenes along', async (t) => {
  const { api, device, state } = await startApp(t);
  const { id } = await device('Desk lamp');
  const bedroom = (await api('POST', '/groups', { name: 'Bedroom', deviceIds: [id] })).body;
  const office = (await api('POST', '/groups', { name: 'Office', deviceIds: [id] })).body;
  await api('POST', '/scenes', { name: 'Work', groupId: office.id });
  let { groups, scenes } = await state();
  assert.deepEqual(
    groups.map((group) => [group.name, group.deviceIds]),
    [
      ['Bedroom', []],
      ['Office', [id]],
    ],
  );
  assert.equal(scenes.length, 1);
  assert.equal((await api('DELETE', `/groups/${office.id}`)).status, 204);
  ({ groups, scenes } = await state());
  assert.deepEqual([groups.map((group) => group.id), scenes], [[bedroom.id], []]);
});

test('a timer runs its actions once and is gone', async (t) => {
  const { api, device, bridge, state } = await startApp(t);
  const actions = [{ device: (await device('Desk lamp')).id, set: { on: false } }];
  const timer = (await api('POST', '/automations', { name: 'Timer', when: { inMs: 1000 }, actions })).body;
  assert.ok(Math.abs(new Date(timer.nextRunAt) - Date.now()) < 2000, timer.nextRunAt); // croner keeps whole seconds
  await until(() => bridge.puts.length === 1);
  assert.deepEqual(bridge.puts[0].body.on, { on: false });
  await until(async () => (await state()).automations.length === 0);
});

test('a daily automation is due at its time in the home’s time zone, and sunset needs a place', async (t) => {
  const { api } = await startApp(t);
  const actions = [{ group: 'all', set: { on: true } }];
  await api('PATCH', '/home', { timeZone: 'America/Toronto' });
  const wake = (
    await api('POST', '/automations', { name: 'Wake', when: { time: '06:30', days: ['mon'] }, actions })
  ).body;
  const local = new Date(wake.nextRunAt).toLocaleString('en-GB', {
    timeZone: 'America/Toronto',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  assert.equal(local, 'Mon 06:30');
  const when = { sun: 'sunset', offsetMs: -1_800_000 };
  const dusk = (await api('POST', '/automations', { name: 'Dusk', when, actions })).body;
  assert.equal(dusk.nextRunAt, null);
  const home = (await api('PATCH', '/home', { latitude: 43.65, longitude: -79.38 })).body;
  const due = new Date((await api('GET', `/automations/${dusk.id}`)).body.nextRunAt);
  const hoursAfterSunset = (due - new Date(home.sunsetAt)) / 3_600_000;
  assert.ok(
    [-0.5, 23.5].some((hours) => Math.abs(hoursAfterSunset - hours) < 0.1),
    `${hoursAfterSunset} h`,
  );
  assert.equal((await api('PATCH', `/automations/${wake.id}`, { enabled: false })).body.nextRunAt, null);
});

test('a presence sensor switches a light on when someone comes, and off only after no one for a while', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge } = await startApp(t, { extraDrivers: [stick] });
  const capabilities = { occupied: { type: 'boolean', access: 'r' } };
  const sees = (occupied) =>
    stick.report([
      {
        nativeId: 's1',
        name: 'Hall sensor',
        kind: 'sensor',
        parent: null,
        reachable: true,
        capabilities,
        state: { occupied },
      },
    ]);
  sees(true);
  const [sensor, lamp] = [(await device('Hall sensor')).id, (await device('Ceiling')).id];
  const rule = (name, when, on) =>
    api('POST', '/automations', { name, when, actions: [{ device: lamp, set: { on } }] });
  await rule('In', { sensor, occupied: true }, true);
  await rule('Out', { sensor, occupied: false, forMs: 300 }, false);
  assert.equal((await rule('Bad', { sensor: lamp, occupied: true }, true)).status, 400);
  await wait(100);
  assert.equal(
    bridge.puts.length,
    0,
    'what the sensor showed before the automations existed switches nothing',
  );
  sees(false);
  await wait(100);
  sees(true); // back before the time is up
  await wait(500);
  assert.deepEqual(
    bridge.puts.map((put) => put.body.on),
    [{ on: true }],
  );
  sees(false);
  await until(() => bridge.puts.length === 2);
  assert.deepEqual(bridge.puts[1].body.on, { on: false });
});

test('a bridge that only cuts its idle event stream is not shown as away', async (t) => {
  const { state, bridge } = await startApp(t);
  bridge.endStream();
  for (let sample = 0; sample < 15; sample++) {
    const { integrations, devices } = await state();
    assert.deepEqual([integrations[0].status, devices[0].reachable], ['ok', true]);
    await wait(20);
  }
});
