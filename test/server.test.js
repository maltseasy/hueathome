import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  // 20,000 K is the coldest any bulb here takes: a room's slider reaches it, and each light takes its own nearest.
  await act({ device: (await device('Desk lamp')).id, set: { kelvin: 20_000 } });
  assert.deepEqual(bridge.puts[1].body.color_temperature, { mirek: 153 });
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
  bridge.lost = 'light-3'; // a lamp without power: the rest of the room still switches
  const { results } = (await act({ group: room.id, set: { on: true } })).body;
  const failed = results.filter((result) => !result.ok);
  assert.deepEqual([results.length, failed.length, failed[0].error.code], [3, 1, 'device_unreachable']);
  assert.match(failed[0].error.message, /cannot reach this light/);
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
  const kinds = ['home', 'integrations', 'devices', 'groups', 'automations', 'scenes', 'collections'];
  assert.deepEqual(Object.keys(snapshot), kinds);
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

test('two lights of one Hue fixture, on one Zigbee radio, are two devices, each sent its own commands', async (t) => {
  const mac = '00:17:88:01:00:00:00:09-0b';
  const lights = [
    { id: 'light-1', name: 'Desk lamp', mac: '00:17:88:01:00:00:00:01-0b', on: true, brightness: 50 },
    { id: 'light-2', name: 'Ceiling', mac: '00:17:88:01:00:00:00:02-0b', on: false, brightness: 80 },
    { id: 'up', name: 'Floor lamp up', mac, on: true, brightness: 40 },
    { id: 'down', name: 'Floor lamp down', mac, on: true, brightness: 90 },
  ];
  const { act, device, bridge, state } = await startApp(t, { lights });
  assert.equal((await state()).devices.length, 4);
  const [up, down] = [await device('Floor lamp up'), await device('Floor lamp down')];
  assert.deepEqual([up.state.brightness, down.state.brightness], [40, 90]);
  await act({ device: up.id, set: { brightness: 10 } });
  await act({ device: down.id, set: { brightness: 20 } });
  assert.deepEqual(
    bridge.puts.map((put) => [put.id, put.body.dimming.brightness]),
    [
      ['up', 10],
      ['down', 20],
    ],
  );
});

test('a light taken off the bridge with the Hue app is not answering, and one paired again is the same light', async (t) => {
  const { act, device, bridge, state } = await startApp(t);
  bridge.remove('light-2');
  await until(async () => !(await device('Ceiling')).reachable);
  assert.equal((await device('Shelf')).reachable, true);
  // Reset and paired again, the desk lamp is a new light to the bridge on the same radio: one read sees both.
  const lamp = await device('Desk lamp');
  const mac = '00:17:88:01:00:00:00:01-0b';
  bridge.add([{ id: 'light-9', name: 'Desk lamp', mac, on: false, brightness: 50 }]);
  bridge.remove('light-1');
  await until(async () => (await device('Desk lamp')).state.on === false);
  assert.equal((await state()).devices.length, 3);
  assert.equal((await device('Desk lamp')).reachable, true);
  await act({ device: lamp.id, set: { on: true } });
  assert.deepEqual(
    bridge.puts.map((put) => put.id),
    ['light-9'],
  );
});

test('a light removed here does not come back when the bridge says it has gone', async (t) => {
  const { api, device, bridge, state } = await startApp(t);
  assert.equal((await api('DELETE', `/devices/${(await device('Desk lamp')).id}`)).status, 204);
  const reads = bridge.keys.length;
  bridge.remove('light-1'); // the bridge's word that it deleted it
  await until(() => bridge.keys.length > reads);
  await wait(100);
  assert.deepEqual(
    (await state()).devices.map((each) => each.name),
    ['Ceiling', 'Shelf'],
  );
});

test('pairing at an address where no bridge answers says so', async (t) => {
  const { api, state, bridge } = await startApp(t);
  await bridge.close();
  await until(async () => (await state()).integrations[0].status === 'unreachable');
  const { status, body } = await api('POST', '/integrations/hue/pair', { ip: '127.0.0.1:9' });
  assert.deepEqual(
    [status, body.error],
    [
      502,
      {
        code: 'device_unreachable',
        message: 'No Hue bridge answered there. Check the address, and that the bridge has power.',
      },
    ],
  );
});

test('a page on another site cannot drive the lights', async (t) => {
  const { api, device } = await startApp(t);
  const body = { actions: [{ device: (await device('Desk lamp')).id, set: { on: false } }] };
  assert.equal((await api('POST', '/actions', body, { origin: 'https://example.com' })).status, 403);
  assert.equal((await api('GET', '/state', undefined, { host: 'lights.example.com' })).status, 403);
  const named = { host: 'lights.example.org', origin: 'https://lights.example.org' }; // its name in config.json
  assert.equal((await api('POST', '/actions', body, named)).status, 200);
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

test('a light is in one room at most, and a removed room takes its automations along', async (t) => {
  const { api, device, state } = await startApp(t);
  const { id } = await device('Desk lamp');
  const bedroom = (await api('POST', '/groups', { name: 'Bedroom', deviceIds: [id] })).body;
  const office = (await api('POST', '/groups', { name: 'Office', deviceIds: [id] })).body;
  const rooms = async () => (await state()).groups.map((group) => [group.id, group.deviceIds]);
  assert.deepEqual(await rooms(), [
    [bedroom.id, []],
    [office.id, [id]],
  ]);
  const actions = [{ group: office.id, set: { on: false } }];
  await api('POST', '/automations', { name: 'Office off', when: { time: '23:00' }, actions });
  assert.equal((await api('DELETE', `/groups/${office.id}`)).status, 204);
  assert.deepEqual(await rooms(), [[bedroom.id, []]]);
  assert.deepEqual((await state()).automations, []);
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

test('a timer to switch something off is dropped once that is off some other way', async (t) => {
  const { api, device, act, state, bridge } = await startApp(t);
  const [desk, ceiling, shelf] = (await state()).devices.map((each) => each.id);
  const room = (await api('POST', '/groups', { name: 'Office', deviceIds: [desk, ceiling, shelf] })).body;
  const offIn = (target) => {
    const actions = [{ ...target, set: { on: false } }];
    return api('POST', '/automations', { name: 'Later', when: { inMs: 60_000 }, actions });
  };
  const waiting = async () =>
    (await state()).automations.map(({ actions: [step] }) => step.device ?? step.group);
  await offIn({ group: room.id });
  await offIn({ device: ceiling }); // off already: it is for when it is next on
  await offIn({ group: 'all' });
  const link = (status) => bridge.push({ id: 'zigbee-light-3', type: 'zigbee_connectivity', status });
  link('connectivity_issue');
  await until(async () => !(await device('Shelf')).reachable);
  await act({ device: desk, set: { on: false } });
  assert.deepEqual(
    await waiting(),
    [room.id, ceiling, 'all'],
    'the shelf is away, not off: it may still be on',
  );
  link('connected');
  await until(async () => (await device('Shelf')).reachable);
  await act({ device: shelf, set: { on: false } });
  assert.deepEqual(await waiting(), [ceiling]);
});

test('a light that went away on holds its timers only for a while, and lets go of them back and off', async (t) => {
  const stick = stubDriver();
  const { api, device, state } = await startApp(t, { extraDrivers: [stick] });
  const lamp =
    (nativeId, name) =>
    (on, reachable = true) =>
      stick.report([
        {
          ...{ nativeId, name, kind: 'light', parent: null, reachable },
          capabilities: { on: { type: 'boolean' } },
          state: { on },
        },
      ]);
  const [reading, floor] = [lamp('a', 'Reading lamp'), lamp('b', 'Floor lamp')];
  reading(true);
  floor(true);
  const ids = [(await device('Reading lamp')).id, (await device('Floor lamp')).id];
  const room = (await api('POST', '/groups', { name: 'Den', deviceIds: ids })).body;
  const actions = [{ group: room.id, set: { on: false } }];
  const later = () => api('POST', '/automations', { name: 'Later', when: { inMs: 60_000 }, actions });
  const timers = async () => (await state()).automations.length;
  await later();
  floor(true, false); // gone from its mesh a moment, or switched off at the wall: either may be
  reading(false);
  assert.equal(await timers(), 1, 'the floor lamp may still be on');
  floor(false);
  assert.equal(await timers(), 0, 'back, and off: nothing is left to switch off');
  reading(true);
  floor(true);
  await later();
  floor(true, false);
  const now = Date.now;
  Date.now = () => now() + 6 * 60_000; // it says nothing for six minutes
  reading(false);
  Date.now = now;
  assert.equal(await timers(), 0, 'away that long, it is no longer taken to be on');
});

test('a switch-off that came due while the server was not running is done at start, unless long ago', async (t) => {
  const saved = (id, nativeId) => ({
    ...{ id, name: id, kind: 'light', integration: 'hue', nativeId, parent: null },
    capabilities: {},
  });
  const due = (id, minutesAgo, device) => ({
    id,
    name: id,
    enabled: true,
    when: { at: new Date(Date.now() - minutesAgo * 60_000).toISOString() },
    actions: [{ device, set: { on: false } }],
  });
  const home = {
    devices: [saved('desk', 'light-1'), saved('ceiling', 'light-2'), saved('shelf', 'light-3')],
    automations: [due('a', 10, 'desk'), due('b', 10, 'ceiling'), due('c', 180, 'shelf')],
  };
  const { bridge, state } = await startApp(t, { home });
  await until(() => bridge.puts.length > 0);
  await wait(100);
  // The ceiling is off already, and the shelf's time was hours ago.
  assert.deepEqual(
    bridge.puts.map((put) => [put.id, put.body.on]),
    [['light-1', { on: false }]],
  );
  assert.deepEqual((await state()).automations, []);
});

test('a daily automation is due at its time on its days, and not while it is switched off', async (t) => {
  const { api } = await startApp(t);
  const body = {
    name: 'Wake',
    when: { time: '06:30', days: ['mon'] },
    actions: [{ group: 'all', set: { on: true } }],
  };
  const wake = (await api('POST', '/automations', body)).body;
  const due = new Date(wake.nextRunAt).toLocaleString('en-GB', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  assert.equal(due, 'Mon 06:30');
  assert.equal((await api('PATCH', `/automations/${wake.id}`, { enabled: false })).body.nextRunAt, null);
  // One with no days would run on none of them: it is refused.
  const none = await api('POST', '/automations', { ...body, when: { time: '06:30', days: [] } });
  assert.equal(none.status, 400);
});

test('a room follows its presence sensor: on when someone comes, off only after no one for a while', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge } = await startApp(t, { extraDrivers: [stick] });
  // A sensor with a night light of its own, as the real one has.
  const capabilities = { on: { type: 'boolean' }, occupied: { type: 'boolean', access: 'r' } };
  const sees = (occupied) =>
    stick.report([
      {
        nativeId: 's1',
        name: 'Hall sensor',
        kind: 'sensor',
        parent: null,
        reachable: true,
        capabilities,
        state: { on: false, occupied },
      },
    ]);
  sees(true);
  const [sensor, lamp] = [(await device('Hall sensor')).id, (await device('Ceiling')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 300 };
  const room = (await api('POST', '/groups', { name: 'Hall', deviceIds: [sensor, lamp], presence })).body;
  await wait(100);
  assert.equal(bridge.puts.length, 0, 'what the sensor showed before the room followed it switches nothing');
  sees(false);
  await wait(100);
  sees(true); // back before the time is up
  await wait(100);
  sees(false);
  await wait(100);
  sees(true); // lost and found again: the same visit, so the room is not switched on twice
  await wait(500);
  assert.deepEqual(
    bridge.puts.map((put) => put.body.on),
    [{ on: true }],
  );
  sees(false);
  await until(() => bridge.puts.length === 2);
  assert.deepEqual(bridge.puts[1].body.on, { on: false });
  // Outside its hours nobody switches the room on; a command to the room leaves the sensor's own light alone.
  const hour = (ahead) => `${String((new Date().getHours() + ahead + 24) % 24).padStart(2, '0')}:00`;
  await api('PATCH', `/groups/${room.id}`, { presence: { ...presence, from: hour(2), to: hour(4) } });
  sees(true);
  await wait(200);
  assert.equal(bridge.puts.length, 2);
  sees(false);
  await api('PATCH', `/groups/${room.id}`, { presence: { ...presence, from: hour(-1), to: hour(2) } });
  sees(true);
  await until(() => bridge.puts.length === 3);
  assert.deepEqual([bridge.puts[2].body.on, stick.sets], [{ on: true }, []]);
  // A countdown follows the time the room asks for now, not the one it began with.
  sees(false);
  await api('PATCH', `/groups/${room.id}`, { presence: { ...presence, offAfterMs: 60_000 } });
  await wait(500);
  assert.equal(bridge.puts.length, 3, 'a time made longer while counting is kept');
});

/** A Zigbee sensor that sees people, as the stub reports it. */
const seer =
  (stick, nativeId, name) =>
  (occupied, reachable = true) =>
    stick.report([
      {
        ...{ nativeId, name, kind: 'sensor', parent: null, reachable },
        capabilities: { occupied: { type: 'boolean', access: 'r' } },
        state: { occupied },
      },
    ]);

test('a room follows its door: on as it opens, off as it closes, and each opening is a new visit', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge, act } = await startApp(t, { extraDrivers: [stick] });
  const capabilities = { occupied: { type: 'boolean', access: 'r', door: true } };
  const door = (open) =>
    stick.report([
      {
        ...{ nativeId: 'd1', name: 'Closet door', kind: 'sensor', parent: null, reachable: true },
        capabilities,
        state: { occupied: open },
      },
    ]);
  door(false);
  const [sensor, lamp] = [(await device('Closet door')).id, (await device('Ceiling')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 0 };
  const room = (await api('POST', '/groups', { name: 'Closet', deviceIds: [sensor, lamp], presence })).body;
  const sent = () => bridge.puts.map((put) => put.body.on?.on);
  const lampIs = (on) => until(async () => (await device('Ceiling')).state.on === on);
  door(true);
  await lampIs(true);
  door(false); // no wait: off as it closes
  await lampIs(false);
  assert.deepEqual(sent(), [true, false]);
  // Put out by hand while the door stood open: closed and opened again, it is a new visit, at once.
  door(true);
  await lampIs(true);
  await act({ group: room.id, set: { on: false } });
  await lampIs(false);
  door(false);
  door(true);
  await lampIs(true);
  assert.deepEqual(sent(), [true, false, true, false, true]);
  // Swung open and shut again before the light has answered: it ends dark.
  await act({ group: room.id, set: { on: false } });
  await lampIs(false);
  door(false);
  door(true);
  door(false);
  await wait(400);
  assert.deepEqual([(await device('Ceiling')).state.on, sent().at(-1)], [false, false]);
  // Switched on behind a closed door, it goes off again.
  const before = bridge.puts.length;
  await act({ group: room.id, set: { on: true } });
  await until(() => bridge.puts.length === before + 2);
  assert.deepEqual(sent().slice(before), [true, false]);
});

/** A contact on a door, as the stub reports it: open, closed, or not yet said (after a start). */
const contact = (stick, nativeId, name) => (open) =>
  stick.report([
    {
      ...{ nativeId, name, kind: 'sensor', parent: null, reachable: true },
      capabilities: { occupied: { type: 'boolean', access: 'r', door: true } },
      state: open === undefined ? {} : { occupied: open },
    },
  ]);

test('a door that closes puts out the light it lit, also one that never said it came on', async (t) => {
  const stick = stubDriver();
  const { api, device } = await startApp(t, { extraDrivers: [stick] });
  // A strip that does as told and answers nothing: the command to it fails, and it is still shown off.
  stick.set = async (nativeId, change) => {
    stick.sets.push(change);
    throw new Error('Strip did not answer');
  };
  const strip = { nativeId: 'l1', name: 'Strip', kind: 'light', parent: null, reachable: true };
  stick.report([{ ...strip, capabilities: { on: { type: 'boolean' } }, state: { on: false } }]);
  const door = contact(stick, 'd1', 'Closet door');
  door(false);
  const deviceIds = [(await device('Closet door')).id, (await device('Strip')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 0 };
  await api('POST', '/groups', { name: 'Closet', deviceIds, presence });
  door(true);
  await until(() => stick.sets.length === 1);
  assert.equal((await device('Strip')).state.on, false);
  door(false);
  await until(() => stick.sets.length === 2);
  assert.deepEqual(stick.sets, [{ on: true }, { on: false }]);
});

test('after a start a lit room waits for the sensor that has yet to speak before it goes dark', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge, act } = await startApp(t, { extraDrivers: [stick] });
  const [front, back] = [contact(stick, 'd1', 'Front door'), contact(stick, 'd2', 'Back door')];
  front(); // listed, as after a start, and not yet heard
  back(false);
  const lamp = (await device('Ceiling')).id;
  await act({ device: lamp, set: { on: true } });
  const deviceIds = [(await device('Front door')).id, (await device('Back door')).id, lamp];
  const presence = { on: true, from: null, to: null, offAfterMs: 0 };
  await api('POST', '/groups', { name: 'Hall', deviceIds, presence });
  await wait(100);
  front(true); // what it says a moment later: it stood open all along
  await wait(300);
  assert.equal((await device('Ceiling')).state.on, true, 'one closed door did not put out the room');
  front(false);
  await until(async () => (await device('Ceiling')).state.on === false);
  assert.deepEqual(
    bridge.puts.map((put) => put.body.on?.on),
    [true, false],
  );
});

test('a room switched off by hand stays off while its sensor loses and finds the one still in it', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge, act } = await startApp(t, { extraDrivers: [stick] });
  const sees = seer(stick, 's1', 'Hall sensor');
  sees(false);
  const [sensor, lamp] = [(await device('Hall sensor')).id, (await device('Ceiling')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 300 };
  const room = (await api('POST', '/groups', { name: 'Hall', deviceIds: [sensor, lamp], presence })).body;
  const sent = () => bridge.puts.map((put) => put.body.on?.on);
  sees(true);
  await until(() => bridge.puts.length === 1);
  await act({ group: room.id, set: { on: false } }); // out by hand, for a film
  await until(async () => (await device('Ceiling')).state.on === false);
  sees(false); // lying still: lost for longer than the room waits, but within a visit
  await wait(500);
  sees(true);
  await wait(200);
  assert.deepEqual(sent(), [true, false]);
  // A room that waits longer than a visit has its person back within that wait, however long.
  await api('PATCH', `/groups/${room.id}`, { presence: { ...presence, offAfterMs: 10 * 60_000 } });
  sees(false);
  const now = Date.now;
  Date.now = () => now() + 6 * 60_000;
  sees(true); // heard at once: only what it decides runs six minutes on
  Date.now = now;
  await wait(200);
  assert.deepEqual(sent(), [true, false]);
});

test('a room with two sensors has someone in it while either sees one, and goes dark once neither does', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge } = await startApp(t, { extraDrivers: [stick] });
  const [sofa, door] = [seer(stick, 'a', 'Sofa sensor'), seer(stick, 'b', 'Door sensor')];
  sofa(false);
  door(null); // known, and has not said yet whom it sees: as after a start
  const ids = await Promise.all(
    ['Door sensor', 'Sofa sensor', 'Ceiling'].map(async (name) => (await device(name)).id),
  );
  const presence = { on: true, from: null, to: null, offAfterMs: 300 };
  await api('POST', '/groups', { name: 'Living', deviceIds: ids, presence });
  const sent = () => bridge.puts.map((put) => put.body.on.on);
  door(true); // the first it says switches nothing on, whatever the other said before
  await wait(100);
  assert.deepEqual(sent(), []);
  door(false);
  door(true); // seen by the one that is not the first in the room: it counts all the same
  await until(() => bridge.puts.length === 1);
  sofa(true);
  door(false); // past the door and on the sofa: someone is still there
  await wait(500);
  assert.deepEqual(sent(), [true]);
  sofa(false); // now neither sees anyone, and both say when the room goes dark
  const due = await until(async () => (await device('Door sensor')).offAt);
  assert.equal((await device('Sofa sensor')).offAt, due);
  await until(() => bridge.puts.length === 2);
  assert.equal((await device('Door sensor')).offAt, null);
  // One that falls silent saying "someone" does not keep the lights on: what it saw last is old news.
  door(true);
  await until(() => bridge.puts.length === 3);
  door(true, false);
  await until(() => bridge.puts.length === 4);
  assert.deepEqual(sent(), [true, false, true, false]);
});

test('a room that waits for the dark is switched on only in the dark, or where its sensor cannot tell', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge } = await startApp(t, { extraDrivers: [stick] });
  const capabilities = {
    occupied: { type: 'boolean', access: 'r' },
    illuminance: { type: 'number', unit: 'lx', access: 'r' },
  };
  const sees = (occupied, illuminance) =>
    stick.report([
      {
        nativeId: 's1',
        name: 'Hall sensor',
        kind: 'sensor',
        parent: null,
        reachable: true,
        capabilities,
        state: { occupied, illuminance },
      },
    ]);
  const switched = () => bridge.puts.map((put) => put.body.on.on);
  sees(false, 200);
  const [sensor, lamp] = [(await device('Hall sensor')).id, (await device('Ceiling')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 300, darkBelowLx: 50 };
  const room = (await api('POST', '/groups', { name: 'Hall', deviceIds: [sensor, lamp], presence })).body;
  assert.deepEqual(room.presence, presence);
  sees(true, 50); // as light as the limit: nothing
  await wait(100);
  assert.deepEqual(switched(), []);
  // Zigbee gives no light level until the sensor has sent one: the room is not held back.
  sees(false, null);
  sees(true, null);
  await until(() => bridge.puts.length === 1);
  sees(false, null);
  await until(() => bridge.puts.length === 2); // off after the wait, as ever
  sees(true, 49);
  await until(() => bridge.puts.length === 3);
  sees(false, 200);
  await until(() => bridge.puts.length === 4); // light or dark, it goes off
  assert.deepEqual(switched(), [true, false, true, false]);
  // A rule written without the limit, as by an app that does not know of it, keeps it. `null` takes it away,
  // and without a limit the light makes no difference.
  const { darkBelowLx: _darkBelowLx, ...any } = presence;
  const patch = async (rule) => (await api('PATCH', `/groups/${room.id}`, { presence: rule })).body.presence;
  assert.deepEqual(await patch(any), presence);
  assert.deepEqual(await patch({ ...any, darkBelowLx: null }), any);
  sees(true, 5000);
  await until(() => bridge.puts.length === 5);
});

test("a level read before a room's lights went off does not keep them off", async (t) => {
  const stick = stubDriver();
  const { api, device, bridge } = await startApp(t, { extraDrivers: [stick] });
  const capabilities = {
    occupied: { type: 'boolean', access: 'r' },
    illuminance: { type: 'number', unit: 'lx', access: 'r' },
  };
  // As Zigbee2MQTT does it: every report carries the level the sensor last sent, however old.
  const sees = (occupied, illuminance) =>
    stick.report([
      {
        nativeId: 's1',
        name: 'Hall sensor',
        kind: 'sensor',
        parent: null,
        reachable: true,
        capabilities,
        state: { occupied, illuminance },
      },
    ]);
  const lampIs = (on) => until(async () => (await device('Ceiling')).state.on === on);
  sees(false, 10);
  const [sensor, lamp] = [(await device('Hall sensor')).id, (await device('Ceiling')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 300, darkBelowLx: 50 };
  await api('POST', '/groups', { name: 'Hall', deviceIds: [sensor, lamp], presence });
  sees(true, 10); // dark: on
  await lampIs(true);
  sees(true, 150); // the lamp's own light
  sees(false, 150);
  await lampIs(false); // off after the wait
  sees(true, 150); // back before the sensor has told of the dark
  await lampIs(true);
  sees(false, 150);
  await lampIs(false);
  // A level it sends after the lights went off is the room's own again: this one is daylight.
  sees(false, 120);
  sees(true, 120);
  await wait(100);
  assert.deepEqual(
    bridge.puts.map((put) => put.body.on.on),
    [true, false, true, false],
  );
});

test("a light switched on where the sensor sees no one goes off after the room's wait all the same", async (t) => {
  const stick = stubDriver();
  const { api, device, bridge, act } = await startApp(t, { extraDrivers: [stick] });
  const sensor = (nativeId, name, capabilities, state) => ({
    nativeId,
    name,
    kind: 'sensor',
    parent: null,
    reachable: true,
    capabilities,
    state,
  });
  const co2 = { type: 'number', unit: 'ppm', label: 'CO₂', access: 'r' };
  stick.report([
    // A sensor that only measures the air, first in the room: the room still follows the one that sees people.
    sensor('a1', 'Air', { co2 }, { co2: 520 }),
    sensor('s1', 'Hall sensor', { occupied: { type: 'boolean', access: 'r' } }, { occupied: false }),
  ]);
  const ids = await Promise.all(
    ['Air', 'Hall sensor', 'Ceiling'].map(async (name) => (await device(name)).id),
  );
  const lamp = ids[2];
  const presence = { on: true, from: null, to: null, offAfterMs: 300 };
  await api('POST', '/groups', { name: 'Hall', deviceIds: ids, presence });
  // Switched on from the page, by hand, with no one in the room: no one comes or goes, yet it goes off.
  await act({ device: lamp, set: { on: true } });
  await until(() => bridge.puts.length === 2);
  assert.deepEqual(
    bridge.puts.map((put) => put.body.on),
    [{ on: true }, { on: false }],
  );
});

test('a sensor says when its room will be switched off, however that countdown began', async (t) => {
  const stick = stubDriver();
  const { app, api, device, bridge, act } = await startApp(t, { extraDrivers: [stick] });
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
  sees(false);
  const ids = await Promise.all(['Hall sensor', 'Ceiling'].map(async (name) => (await device(name)).id));
  const presence = { on: false, from: null, to: null, offAfterMs: 60_000 };
  const room = (await api('POST', '/groups', { name: 'Hall', deviceIds: ids, presence })).body;
  const offAt = async () => (await device('Hall sensor')).offAt;
  const patch = (offAfterMs) => api('PATCH', `/groups/${room.id}`, { presence: { ...presence, offAfterMs } });
  assert.equal(await offAt(), null, 'no light is on: nothing counts down');
  // Switched on by hand with no one there: no one has come or gone, so there is no `since` to count from.
  const before = Date.now();
  await act({ device: ids[1], set: { on: true } });
  const due = Date.parse(await until(offAt));
  assert.ok(due >= before + 60_000 && due <= Date.now() + 60_000);
  // A longer wait moves it. A shorter one does not: the timer that is set still rings when it was to.
  await patch(120_000);
  assert.equal(Date.parse(await offAt()), due + 60_000);
  await patch(300);
  assert.equal(Date.parse(await offAt()), due);
  await patch(null);
  assert.equal(await offAt(), null);
  await patch(300);
  sees(true);
  await wait(50);
  assert.equal(await offAt(), null, 'someone is there');
  // The stream's last word of the sensor is the one with the time, not the report that started the count.
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const stream = await fetch(`${address}/api/v1/events`);
  let text = '';
  const read = async () => {
    for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) text += chunk;
  };
  read().catch(() => {}); // cut when the app closes
  await until(() => text.includes('event: state'));
  const heard = () =>
    [...text.matchAll(/^event: change\ndata: (.*)$/gm)]
      .map(([, data]) => JSON.parse(data))
      .filter((change) => change.id === ids[0])
      .map((change) => change.value.offAt);
  sees(false);
  await wait(100);
  assert.ok(heard().at(-1));
  await until(() => bridge.puts.at(-1).body.on.on === false);
  // Switching off starts no second countdown while the lights are still on their way off.
  await wait(700);
  assert.deepEqual([await offAt(), heard().at(-1)], [null, null]);
  assert.deepEqual(
    bridge.puts.map((put) => put.body.on.on),
    [true, false],
  );
});

test('a sensor that stopped answering switches nothing off, whatever it last saw', async (t) => {
  const stick = stubDriver();
  const { api, device, bridge, act } = await startApp(t, { extraDrivers: [stick] });
  const capabilities = { occupied: { type: 'boolean', access: 'r' } };
  // Always "no one": only whether the sensor still answers changes.
  const answers = (reachable) =>
    stick.report([
      {
        nativeId: 's1',
        name: 'Hall sensor',
        kind: 'sensor',
        parent: null,
        reachable,
        capabilities,
        state: { occupied: false },
      },
    ]);
  const sent = async () => {
    await wait(700);
    return bridge.puts.map((put) => put.body.on.on);
  };
  answers(true);
  const [sensor, lamp] = [(await device('Hall sensor')).id, (await device('Ceiling')).id];
  const presence = { on: true, from: null, to: null, offAfterMs: 300 };
  await api('POST', '/groups', { name: 'Hall', deviceIds: [sensor, lamp], presence });
  answers(false); // unplugged: its "no one" is old news, the room may well be in use
  await act({ device: lamp, set: { on: true } });
  assert.deepEqual(await sent(), [true]);
  answers(true);
  answers(false); // silent again while the room's wait counts
  assert.deepEqual(await sent(), [true]);
  answers(true); // back, and still no one: the wait counts from now
  assert.deepEqual(await sent(), [true, false]);
});

test('a bridge that only cuts its idle event stream is not shown as away', async (t) => {
  const { state, bridge } = await startApp(t);
  const answering = async () => {
    for (let sample = 0; sample < 10; sample++) {
      const { integrations, devices } = await state();
      assert.deepEqual([integrations[0].status, devices[0].reachable], ['ok', true]);
      await wait(20);
    }
  };
  bridge.endStream();
  await answering();
  // A read that hangs through the next cut and fails once the stream is back is no news about the bridge.
  await until(() => bridge.streams.size === 1);
  bridge.stall = true;
  bridge.endStream();
  await until(() => bridge.held.length > 0);
  bridge.stall = false;
  await until(() => bridge.streams.size === 1);
  await wait(100);
  bridge.fail();
  await answering();
});
test('an older home.json still loads, and a light the bridge no longer lists can be removed', async (t) => {
  const gone = { id: 'aaaaaaaaaaaa', name: 'Gone', kind: 'light', integration: 'hue', nativeId: 'light-9' };
  const dusk = { id: 'bbbbbbbbbbbb', name: 'Dusk', enabled: true, when: { sun: 'sunset' }, actions: [] };
  const home = {
    devices: [{ ...gone, parent: null, capabilities: {} }],
    scenes: [{ id: 'cccccccccccc', name: 'Evening', groupId: 'all', states: {} }],
    settings: { latitude: 43.65, longitude: -79.38, timeZone: 'America/Toronto' },
    automations: [dusk],
  };
  const { api, state } = await startApp(t, { home });
  assert.equal((await api('DELETE', `/devices/${gone.id}`)).status, 204);
  assert.equal((await api('PATCH', `/devices/${(await state()).devices[0].id}`, {})).body.name, 'Desk lamp');
  assert.equal((await state()).devices.length, 3);
});

test('the history keeps each command with who sent it, a drag as one, and a change made elsewhere', async (t) => {
  const { act, api, device, bridge } = await startApp(t);
  const lamp = await device('Desk lamp');
  const ceiling = await device('Ceiling');
  for (let i = 1; i <= 5; i += 1) await act({ device: lamp.id, set: { brightness: i * 10 } });
  bridge.push({ id: 'light-2', on: { on: true } }); // the ceiling, switched on with the Hue app
  const of = async (id) => (await api('GET', `/history${id ? `?device=${id}` : ''}`)).body.history;
  await until(async () => (await of(ceiling.id)).length === 1);
  assert.deepEqual(
    (await of()).map(({ device: id, what, by, set }) => [id, what, by, set]),
    [
      [ceiling.id, 'changed', null, { on: true }],
      [lamp.id, 'command', 'API', { brightness: 50 }],
    ],
  );
  // A bridge takes a command for a light that is not answering as if it had worked: the history does not.
  bridge.push({ id: 'zigbee-light-3', type: 'zigbee_connectivity', status: 'connectivity_issue' });
  await until(async () => !(await device('Shelf')).reachable);
  const shelf = (await device('Shelf')).id;
  const { results } = (await act({ device: shelf, set: { on: true } })).body;
  assert.equal(results[0].ok, true);
  assert.equal((await of(shelf))[0].error, 'Shelf was not answering');
});

test('the history keeps a switch-off apart from the switch-on after it, and a failure apart from what follows', async (t) => {
  const { act, api, device, bridge } = await startApp(t);
  const lamp = (await device('Desk lamp')).id;
  await act({ device: lamp, set: { on: false } });
  await act({ device: lamp, set: { on: true, brightness: 10 } }); // a drag from off: on, then dimmed
  await act({ device: lamp, set: { brightness: 15 } });
  bridge.lost = 'light-1';
  await act({ device: lamp, set: { brightness: 20 } });
  bridge.lost = null;
  await act({ device: lamp, set: { brightness: 30 } });
  const rows = (await api('GET', `/history?device=${lamp}`)).body.history;
  assert.deepEqual(
    rows.map(({ set, error }) => [set, error]),
    [
      [{ brightness: 30 }, undefined],
      [{ brightness: 20 }, 'The Hue bridge cannot reach this light. Check that it has power.'],
      [{ on: true, brightness: 15 }, undefined],
      [{ on: false }, undefined],
    ],
  );
});

test('a timer whose time has passed can be switched off, but not on or saved again', async (t) => {
  const { api } = await startApp(t);
  const actions = [{ group: 'all', set: { on: false } }];
  const when = { at: new Date(Date.now() + 200).toISOString() };
  const timer = (await api('POST', '/automations', { name: 'Later', enabled: false, when, actions })).body;
  await wait(300);
  const passed = { code: 'conflict', message: 'That timer’s time has passed. Set a new time.' };
  for (const patch of [{ enabled: true }, { name: 'Soon' }]) {
    const { status, body } = await api('PATCH', `/automations/${timer.id}`, patch);
    assert.deepEqual([status, body.error], [409, passed]);
  }
  const off = await api('PATCH', `/automations/${timer.id}`, { enabled: false });
  assert.deepEqual([off.status, off.body.name], [200, 'Later']);
  // With a new time it is a timer again.
  const again = await api('PATCH', `/automations/${timer.id}`, { enabled: true, when: { inMs: 60_000 } });
  assert.ok(again.body.nextRunAt);
});

test('two rooms cannot have the same name, whatever the case', async (t) => {
  const twins = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb'].map((id) => ({
    id,
    name: 'Twin',
    type: 'room',
    deviceIds: [],
  }));
  const { api } = await startApp(t, { home: { groups: twins } });
  const study = (await api('POST', '/groups', { name: 'Study' })).body;
  const taken = await api('POST', '/groups', { name: ' study ' });
  const error = { code: 'conflict', message: 'There is already a room called Study.' };
  assert.deepEqual([taken.status, taken.body.error], [409, error]);
  assert.equal((await api('PATCH', `/groups/${twins[0].id}`, { name: 'STUDY' })).status, 409);
  assert.equal((await api('PATCH', `/groups/${study.id}`, { name: 'study' })).status, 200);
  // Two that were saved alike before this rule still load, and take every other change.
  const kept = await api('PATCH', `/groups/${twins[0].id}`, { name: 'Twin', deviceIds: [] });
  assert.equal(kept.status, 200);
});

test('a time that is not one is refused in a sentence a person can act on', async (t) => {
  const { api } = await startApp(t);
  const error = ['bad_request', 'That is not a time. Use 07:30, for example.'];
  const said = ({ status, body }) => [status, body.error.code, body.error.message];
  const actions = [{ group: 'all', set: { on: true } }];
  const timed = await api('POST', '/automations', { name: 'Wake', when: { time: '' }, actions });
  assert.deepEqual(said(timed), [400, ...error]);
  const presence = { on: true, from: '25:00', to: '07:00', offAfterMs: null };
  assert.deepEqual(said(await api('POST', '/groups', { name: 'Hall', presence })), [400, ...error]);
});

test("a lamp's history holds what was done to its parts, and says once that it stopped answering", async (t) => {
  const stick = stubDriver();
  const { api, device, act } = await startApp(t, { extraDrivers: [stick] });
  const lit = (nativeId, name, parent, on, reachable) => ({
    ...{ nativeId, name, parent, kind: 'light', reachable },
    capabilities: { on: { type: 'boolean' } },
    state: { on },
  });
  // A part answers when its lamp does, as a Govee lamp's parts do.
  const say = (on, reachable = true) =>
    stick.report([lit('L', 'Lamp', null, on, reachable), lit('L/ring', 'Lamp ring', 'L', on, reachable)]);
  stick.set = async () => say(true); // as a Govee lamp does: lighting a part lights the lamp
  say(false);
  const [lamp, ring] = [(await device('Lamp')).id, (await device('Lamp ring')).id];
  await act({ device: ring, set: { on: true } });
  const told = async (id, limit = 50) =>
    (await api('GET', `/history?device=${id}&limit=${limit}`)).body.history.map((e) => [e.device, e.what]);
  assert.deepEqual(await told(lamp), [[ring, 'command']]);
  assert.deepEqual(await told(ring), [[ring, 'command']]);
  say(true, false);
  say(true);
  // The part's own going and coming are no rows of the lamp's history, nor do they use up its limit.
  const gone = [
    [lamp, 'back'],
    [lamp, 'away'],
    [ring, 'command'],
  ];
  assert.deepEqual(await told(lamp, 3), gone);
  assert.deepEqual(await told(ring), [
    [ring, 'back'],
    [ring, 'away'],
    [ring, 'command'],
  ]);
});

test('a phone that leaves home or comes back runs what waits for that only when it is a change, and news', async (t) => {
  const { api, state, act } = await startApp(t);
  await act({ group: 'all', set: { on: true } });
  const lit = async () => (await state()).devices.filter((each) => each.state.on === true).length;
  const all = await lit();
  assert.ok(all >= 3);
  const step = (on) => [{ group: 'all', set: { on } }];
  await api('POST', '/automations', {
    name: 'Leaving home',
    when: { location: 'leave' },
    actions: step(false),
  });
  const arriving = { name: 'Arriving home', when: { location: 'arrive' }, actions: step(true) };
  const back = (await api('POST', '/automations', arriving)).body;
  assert.equal(back.nextRunAt, null);
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const report = async (event, at) => (await api('POST', '/location', { event, at })).body;
  // The first report only says where the phone is; and what the phone could not send until long after runs
  // nothing, but is where the phone was: the next report is a change again.
  assert.deepEqual(await report('arrive', ago(40)), { ran: 0, ignored: 'first' });
  assert.deepEqual(await report('leave', ago(30)), { ran: 0, ignored: 'late' });
  assert.deepEqual(await report('arrive', ago(20)), { ran: 0, ignored: 'late' });
  assert.equal((await state()).home.location.event, 'arrive');
  assert.equal(await lit(), all);
  // Leaving just now is a change, and news: everything goes off.
  assert.deepEqual(await report('leave', ago(0.1)), { ran: 1, ignored: null });
  await until(async () => (await lit()) === 0);
  // Said again, or older than what was last taken: nothing.
  assert.deepEqual(await report('leave', ago(0.01)), { ran: 0, ignored: 'same' });
  assert.deepEqual(await report('arrive', ago(5)), { ran: 0, ignored: 'old' });
  assert.equal((await state()).home.location.event, 'leave');
  // One that is switched off does not run; and a phone whose clock runs ahead is taken to mean now.
  await api('PATCH', `/automations/${back.id}`, { enabled: false });
  assert.deepEqual(await report('arrive', ago(0)), { ran: 0, ignored: null });
  await wait(5);
  assert.deepEqual(await report('leave', ago(-60)), { ran: 1, ignored: null });
  assert.ok(Date.parse((await state()).home.location.at) <= Date.now());
  assert.equal(await lit(), 0);
  assert.equal((await api('POST', '/location', { event: 'gone', at: ago(0) })).status, 400);
});

test('a phone that is back within the wait after leaving has switched nothing off, and switches nothing on', async (t) => {
  const { api, state, act, device } = await startApp(t, { leftMs: 150 });
  await act({ group: 'all', set: { on: true } });
  await act({ device: (await device('Desk lamp')).id, set: { on: false } }); // put out by hand
  const lit = async () => (await state()).devices.filter((each) => each.state.on === true).length;
  const before = await lit();
  const step = (on) => [{ group: 'all', set: { on } }];
  await api('POST', '/automations', {
    name: 'Leaving home',
    when: { location: 'leave' },
    actions: step(false),
  });
  await api('POST', '/automations', {
    name: 'Arriving home',
    when: { location: 'arrive' },
    actions: step(true),
  });
  const report = async (event, minutesAgo = 0) =>
    (await api('POST', '/location', { event, at: new Date(Date.now() - minutesAgo * 60_000).toISOString() }))
      .body;
  await report('arrive', 40);
  // At the edge of its fence a phone leaves and is back: nothing went off, and what a hand put out stays out.
  assert.deepEqual(await report('leave'), { ran: 1, ignored: null });
  await wait(20);
  assert.deepEqual(await report('arrive'), { ran: 0, ignored: 'back' });
  await wait(300);
  assert.equal(await lit(), before);
  // A leaving that stands switches off once the wait is over, not before.
  await wait(5);
  assert.deepEqual(await report('leave'), { ran: 1, ignored: null });
  assert.equal(await lit(), before);
  await until(async () => (await lit()) === 0);
  // Forgetting home: where the owner is, is no longer known.
  assert.equal((await api('DELETE', '/location')).status, 204);
  assert.equal((await state()).home.location, null);
});

for (const [down, when] of [
  [0, 'within the wait'],
  [1200, 'once it is over'],
])
  test(`a leaving still waiting when the server stops switches off all the same, back ${when}`, async (t) => {
    const first = await startApp(t, { leftMs: 1000 });
    const actions = [{ group: 'all', set: { on: false } }];
    await first.api('POST', '/automations', { name: 'Leaving home', when: { location: 'leave' }, actions });
    const report = async (event, minutesAgo) => {
      const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
      return (await first.api('POST', '/location', { event, at })).body;
    };
    await report('arrive', 40);
    assert.deepEqual(await report('leave', 0), { ran: 1, ignored: null });
    await first.app.close(); // a restart, say after an update
    const saved = () => JSON.parse(fs.readFileSync(`${first.dir}/home.json`));
    await until(() => saved().location.event === 'leave');
    await wait(down);
    assert.equal(first.bridge.puts.length, 0);
    const second = await startApp(t, { home: saved() });
    const lit = async () => (await second.state()).devices.filter((each) => each.state.on === true);
    await until(async () => (await lit()).length === 0);
  });

test('a button press runs what waits for it, and "on and off" goes by what is on', async (t) => {
  const zigbee = stubDriver();
  const { api, state, act, device } = await startApp(t, { extraDrivers: [zigbee] });
  const press = { type: 'event', values: ['single', 'double'], access: 'r' };
  const seen = { nativeId: '0x01', address: 'zigbee:01', name: 'Button', kind: 'sensor', parent: null };
  const button = { ...seen, reachable: true, capabilities: { press }, state: {} };
  zigbee.report([button]);
  const { id } = await device('Button');
  await act({ group: 'all', set: { on: false } });
  const lit = async () => (await state()).devices.filter((each) => each.state.on === true).length;
  const actions = [{ group: 'all', set: { on: true }, toggle: true }];
  const waits = (name) => ({ name: 'All on and off', when: { button: id, press: name }, actions });
  assert.equal((await api('POST', '/automations', waits('single'))).status, 201);
  assert.equal((await api('POST', '/automations', waits('triple'))).status, 400); // no press of this button
  zigbee.report([{ ...button, pressed: 'single' }]);
  await until(async () => (await lit()) === 3);
  zigbee.report([button]); // it only says it is there: no press
  zigbee.report([{ ...button, pressed: 'double' }]); // nothing waits for this one
  await wait(100);
  assert.equal(await lit(), 3);
  zigbee.report([{ ...button, pressed: 'single' }]);
  await until(async () => (await lit()) === 0);
  assert.ok((await state()).automations[0].lastRunAt);
  // A button that is removed takes what its presses ran along.
  assert.equal((await api('DELETE', `/devices/${id}`)).status, 204);
  assert.deepEqual((await state()).automations, []);
});

test('a step may dress what it switches on in a random scene: a colour for each light that takes one', async (t) => {
  const { api, act, state, bridge } = await startApp(t);
  await act({ group: 'all', set: { on: false } });
  bridge.puts.length = 0;
  const step = { group: 'all', set: { on: true, brightness: 40 }, toggle: true, scene: 'random' };
  assert.equal((await act(step)).status, 400); // an automation's to do: a plain command takes no scene
  const timer = { name: 'Colours', when: { inMs: 1000 }, actions: [step] };
  assert.equal((await api('POST', '/automations', timer)).status, 201);
  await until(() => bridge.puts.length === 3);
  const sent = (id) => bridge.puts.find((put) => put.id === id).body;
  // The desk lamp and the shelf take colour, the ceiling only a white: it is switched on as it was.
  const [desk, ceiling, shelf] = ['light-1', 'light-2', 'light-3'].map(sent);
  assert.deepEqual([desk.on, ceiling.on, shelf.on], Array(3).fill({ on: true }));
  assert.deepEqual([desk.dimming, ceiling.dimming], Array(2).fill({ brightness: 40 }));
  assert.ok(desk.color && shelf.color && !ceiling.color);
  assert.notDeepEqual(desk.color, shelf.color);
  // With `toggle`, lights that are on are only switched off: no new colours.
  bridge.puts.length = 0;
  await api('POST', '/automations', timer);
  await until(() => bridge.puts.length === 3);
  assert.deepEqual(
    bridge.puts.map(({ body }) => [body.on, body.color]),
    Array(3).fill([{ on: false }, undefined]),
  );
  await until(async () => (await state()).automations.length === 0);
});

test("a knob's turn moves each light that is on from where it is, its clicks adding up, and lights a dark home low", async (t) => {
  const zigbee = stubDriver();
  const { api, act, device, bridge } = await startApp(t, { extraDrivers: [zigbee] });
  const press = { type: 'event', values: ['rotate_left', 'rotate_right'], access: 'r' };
  const seen = { nativeId: '0x02', address: 'zigbee:02', name: 'Knob', kind: 'sensor', parent: null };
  const knob = { ...seen, reachable: true, capabilities: { press }, state: {} };
  zigbee.report([knob]);
  const { id } = await device('Knob');
  const turn = (name, way, dim) => ({
    name,
    when: { button: id, press: way },
    actions: [{ group: 'all', set: {}, dim }],
  });
  assert.equal((await api('POST', '/automations', turn('Dimmer', 'rotate_left', -10))).status, 201);
  assert.equal((await api('POST', '/automations', turn('Brighter', 'rotate_right', 10))).status, 201);
  assert.equal((await api('POST', '/automations', turn('Nothing', 'rotate_right', 0))).status, 400);
  const clicks = (way, times) =>
    Array.from({ length: times }, () => zigbee.report([{ ...knob, pressed: way }]));
  const levels = async () => {
    const lights = await Promise.all(['Desk lamp', 'Ceiling', 'Shelf'].map(device));
    return lights.map(({ state }) => (state.on ? state.brightness : 'off')).join();
  };
  // Four clicks faster than the lights can be told: the desk lamp (at 50) and the shelf (at 100) each end 40
  // lower, told twice and not four times, and the ceiling, which is off, is left alone.
  clicks('rotate_left', 4);
  await until(async () => (await levels()) === '10,off,60');
  assert.equal(bridge.puts.length, 4);
  assert.deepEqual(bridge.puts[0].body.dynamics, { duration: 400 });
  // A light at its lowest stays on, and is not told again.
  clicks('rotate_left', 2);
  await until(async () => (await levels()) === '1,off,40');
  bridge.puts.length = 0;
  clicks('rotate_left', 1);
  await until(async () => (await levels()) === '1,off,30');
  assert.deepEqual(
    bridge.puts.map((put) => put.id),
    ['light-3'],
  );
  // The same step as a plain command; turned down on a light that is off, it asks for nothing.
  const ceiling = (await device('Ceiling')).id;
  const down = await act({ device: ceiling, set: {}, dim: -10 });
  assert.deepEqual([down.status, down.body.results], [200, []]);
  // Turned up where nothing is on, everything comes on, that low.
  await act({ group: 'all', set: { on: false } });
  await wait(300); // the last turn is over
  clicks('rotate_right', 1);
  await until(async () => (await levels()) === '10,10,10');
  // A turn that says how far it went, 15 percent of the way, is three clicks' worth.
  await wait(300);
  zigbee.report([{ ...knob, pressed: 'rotate_right', far: 15 }]);
  await until(async () => (await levels()) === '40,40,40');
});

test('a knob turned up in a dark home lights it whatever a light that is away last said, and only what dims', async (t) => {
  const zigbee = stubDriver();
  const { act, device } = await startApp(t, { extraDrivers: [zigbee] });
  const on = { type: 'boolean' };
  const brightness = { type: 'number', min: 1, max: 100, unit: '%' };
  const lamp = { nativeId: '0x03', address: 'zigbee:03', name: 'Lamp', kind: 'light', parent: null };
  const mist = { nativeId: '0x04', address: 'zigbee:04', name: 'Mist', kind: 'humidifier', parent: null };
  await act({ group: 'all', set: { on: false } });
  // A lamp without power, last heard on, and a humidifier that is off.
  zigbee.report([
    { ...lamp, reachable: false, capabilities: { on, brightness }, state: { on: true, brightness: 80 } },
    { ...mist, reachable: true, capabilities: { on }, state: { on: false } },
  ]);
  const humidifier = (await device('Mist')).id;
  const asked = await act({ device: humidifier, set: {}, dim: 10 });
  assert.deepEqual([asked.status, asked.body.results, zigbee.sets], [200, [], []]); // no light: nothing to dim
  await act({ group: 'all', set: {}, dim: 10 });
  const lights = await Promise.all(['Desk lamp', 'Ceiling', 'Shelf'].map(device));
  assert.deepEqual(
    lights.map(({ state }) => [state.on, state.brightness]),
    Array(3).fill([true, 10]),
  );
  // A step that dims does nothing else: it switches nothing, sets no look and is no scene.
  for (const more of [{ toggle: true }, { set: { on: true } }, { set: { kelvin: 3000 } }])
    assert.equal((await act({ group: 'all', set: {}, dim: 10, ...more })).status, 400);
  assert.equal((await act({ group: 'all', set: { transitionMs: 1000 }, dim: 10 })).status, 200);
});

test('a turn goes on from what a light was last asked for, whatever it says of an older command meanwhile', async (t) => {
  const zigbee = stubDriver();
  const { act, device } = await startApp(t, { extraDrivers: [zigbee] });
  const capabilities = {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
  };
  const seen = { nativeId: '0x05', address: 'zigbee:05', name: 'Lamp', kind: 'light', parent: null };
  const lamp = { ...seen, reachable: true, capabilities };
  zigbee.report([{ ...lamp, state: { on: true, brightness: 100 } }]);
  const { id } = await device('Lamp');
  await act({ device: id, set: {}, dim: -10 });
  await act({ device: id, set: {}, dim: -10 });
  // A bridge's word of the first command comes after the second was sent: the lamp is not back at 90.
  zigbee.report([{ ...lamp, state: { on: true, brightness: 90 } }]);
  await act({ device: id, set: {}, dim: -10 });
  assert.deepEqual(
    zigbee.sets.map(({ change }) => change.brightness),
    [90, 80, 70],
  );
});
