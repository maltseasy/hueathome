// /api/v1 end to end: actions, documents, home and the event stream, against a fake bridge.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeBridge } from '../support/fake-bridge.js';
import { resourceId } from '../support/fake-hue-resources.js';
import { FakeClock } from '../support/fake-clock.js';
import { readEvents } from '../support/event-reader.js';
import { API, startTestApp } from '../support/test-app.js';
import { until } from '../support/wait.js';

const ACTIONS = `${API}/actions`;
// Ids as an install that already had the fake bridge paired gets them: lights in order, then rooms.
const DESK = '000000000001';
const CEILING = '000000000002';
const PLUG = '000000000003';
const BEDROOM = '000000000004';
/** Where the fake bridge takes commands for light n, and for its Bedroom room. */
const LIGHT = (n) => `/clip/v2/resource/light/${resourceId('light', n)}`;
const BEDROOM_LIGHTS = `/clip/v2/resource/grouped_light/${resourceId('grouped_light', '10001')}`;

/**
 * An existing install: data/config.json with the bridge paired and no home.json, as every install
 * has before this version. Returns the app, the bridge, and their data folder.
 */
async function startPaired(t, { clock, bridgeOptions } = {}) {
  const bridge = new FakeBridge(bridgeOptions);
  await bridge.start();
  t.after(() => bridge.stop());
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
  const app = await startTestApp({ dataDir, clock });
  t.after(() => app.stop());
  return { app, bridge, dataDir };
}

const act = (app, ...actions) => app.post(ACTIONS, { actions });
const device = async (app, id) => (await app.get(`${API}/devices/${id}`)).body;

// ---- an existing install ------------------------------------------------------------

test('an install paired before this version comes up with its lights, and the bridge rooms imported once', async (t) => {
  const { app, dataDir } = await startPaired(t);
  const { devices, groups, integrations } = await app.state();
  assert.equal(integrations[0].status, 'ok');
  assert.deepEqual(
    devices.map((d) => [d.id, d.name, d.kind, d.integration, d.reachable]),
    [
      [DESK, 'Desk lamp', 'light', 'hue', true],
      [CEILING, 'Ceiling', 'light', 'hue', true],
      [PLUG, 'Smart plug', 'plug', 'hue', false],
    ],
  );
  assert.deepEqual(groups, [{ id: BEDROOM, name: 'Bedroom', type: 'room', deviceIds: [DESK, CEILING] }]);

  app.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'home.json'), 'utf8'));
  assert.deepEqual(saved.runtime, { imported: ['hue'] });
  assert.deepEqual(saved.devices[0], {
    id: DESK,
    name: 'Desk lamp',
    kind: 'light',
    integration: 'hue',
    nativeId: resourceId('light', 1),
    address: 'zigbee:0017880100000001',
    parent: null,
    // `loop` is the server's own, added as the device is served, not something the light reported.
    capabilities: Object.fromEntries(
      Object.entries(devices[0].capabilities).filter(([key]) => key !== 'loop'),
    ),
  });
  assert.equal('state' in saved.devices[0], false, 'state lives in memory only');
  assert.equal(fs.statSync(path.join(dataDir, 'home.json')).mode & 0o777, 0o600);
});

test('a room deleted here is not imported again at the next start', async (t) => {
  const { app, dataDir } = await startPaired(t);
  assert.equal((await app.delete(`${API}/groups/${BEDROOM}`)).status, 204);
  await app.stop();
  const again = await startTestApp({ dataDir });
  t.after(() => again.stop());
  assert.deepEqual((await again.state()).groups, []);
});

// ---- reading ---------------------------------------------------------------------------

test('the snapshot holds every collection, and each can be read alone', async (t) => {
  const { app } = await startPaired(t);
  const state = await app.state();
  assert.deepEqual(Object.keys(state).sort(), [
    'automations',
    'devices',
    'groups',
    'home',
    'integrations',
    'people',
    'scenes',
  ]);
  for (const collection of ['devices', 'groups', 'scenes', 'automations', 'people', 'integrations']) {
    const res = await app.get(`${API}/${collection}`);
    assert.deepEqual([res.status, res.body], [200, { [collection]: state[collection] }], collection);
  }
  assert.deepEqual(await device(app, DESK), state.devices[0]);
  assert.deepEqual((await app.get(`${API}/integrations/hue`)).body, state.integrations[0]);
  assert.deepEqual((await app.get(`${API}/groups/${BEDROOM}`)).body, state.groups[0]);
});

test('"all" is not a stored group, and unknown documents are 404 with the error shape', async (t) => {
  const { app } = await startPaired(t);
  for (const url of [
    `${API}/groups/all`,
    `${API}/scenes/x`,
    `${API}/people/x`,
    `${API}/integrations/govee`,
  ]) {
    const res = await app.get(url);
    assert.equal(res.status, 404, url);
    assert.equal(res.body.error.code, 'not_found');
  }
});

// ---- actions ---------------------------------------------------------------------------

test('a device action sends one command, answers per device, and the new state is served at once', async (t) => {
  const { app, bridge } = await startPaired(t);
  const res = await act(app, {
    device: DESK,
    set: { on: true, color: '#00ff00', brightness: 60, transitionMs: 2000 },
  });
  assert.deepEqual([res.status, res.body], [200, { results: [{ action: 0, device: DESK, ok: true }] }]);
  assert.deepEqual(bridge.puts, [
    {
      path: LIGHT(1),
      body: {
        dynamics: { duration: 2000 },
        on: { on: true },
        dimming: { brightness: 60 },
        color: { xy: { x: 0.1724, y: 0.7468 } },
      },
    },
  ]);
  assert.deepEqual((await device(app, DESK)).state, {
    on: true,
    brightness: 60,
    kelvin: null,
    color: '#00ff00',
    loop: null,
  });
  assert.equal(
    app.logs.filter((l) =>
      /INFO {2}\[engine\] Changed lights origin=api device=000000000001 keys=on,color,brightness,transitionMs devices=1 failures=0$/.test(
        l,
      ),
    ).length,
    1,
  );
});

test('a brightness or colour does not switch a light on: aimed at one that is off, it is refused with device_off', async (t) => {
  const { app, bridge } = await startPaired(t);
  const res = await act(app, { device: CEILING, set: { brightness: 40 } });
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, {
    error: { code: 'device_off', message: 'Ceiling is off. Switch it on first.' },
    results: [{ action: 0, device: CEILING, ok: false, error: res.body.error }],
  });
  assert.deepEqual(bridge.puts, []);

  assert.equal((await act(app, { device: CEILING, set: { on: true, brightness: 40 } })).status, 200);
  assert.deepEqual(bridge.puts[0].body, {
    dynamics: { duration: 200 },
    on: { on: true },
    dimming: { brightness: 40 },
  });
});

test('off is always sent, even to a light believed off', async (t) => {
  const { app, bridge } = await startPaired(t);
  assert.equal((await act(app, { device: CEILING, set: { on: false } })).status, 200);
  assert.deepEqual(bridge.puts, [
    { path: LIGHT(2), body: { dynamics: { duration: 200 }, on: { on: false } } },
  ]);
});

test('a group action skips lights that are off and reports unreachable ones without sending to them', async (t) => {
  const { app, bridge } = await startPaired(t);
  await app.post(`${API}/groups`, { name: 'Everything', type: 'zone', deviceIds: [DESK, CEILING, PLUG] });
  const zone = (await app.state()).groups.find((g) => g.name === 'Everything').id;

  const res = await act(app, { group: zone, set: { brightness: 30 } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.results, [
    { action: 0, device: DESK, ok: true },
    {
      action: 0,
      device: PLUG,
      ok: false,
      error: { code: 'device_unreachable', message: 'Smart plug did not respond. Check that it has power.' },
    },
  ]);
  assert.deepEqual(
    bridge.puts.map((p) => p.path),
    [LIGHT(1)],
    'Ceiling was off; the plug cannot dim and is away',
  );
});

test('a group action whose every light is off is an empty success', async (t) => {
  const { app } = await startPaired(t);
  await act(app, { device: DESK, set: { on: false } });
  const res = await act(app, { group: BEDROOM, set: { kelvin: 3000 } });
  assert.deepEqual([res.status, res.body], [200, { results: [] }]);
});

test('"all" reaches every light but never a plug, and each takes only what it can', async (t) => {
  const { app, bridge } = await startPaired(t);
  await app.post(`${API}/groups`, { name: 'Everything', type: 'zone', deviceIds: [DESK, PLUG] });
  const res = await act(app, { group: 'all', set: { on: true, kelvin: 2000, transitionMs: 0 } });
  assert.deepEqual(
    res.body.results.map((r) => r.device),
    [DESK, CEILING],
  );
  // Desk lamp and Ceiling are every reachable light of the bridge's Bedroom: one room command.
  assert.deepEqual(bridge.puts, [
    {
      path: BEDROOM_LIGHTS,
      body: { dynamics: { duration: 0 }, on: { on: true }, color_temperature: { mirek: 500 } },
    },
  ]);
  assert.equal(bridge.light(2).color_temperature.mirek, 500);
});

test('a Change a room command cannot carry, or lights that are not a whole bridge room, go light by light', async (t) => {
  const { app, bridge } = await startPaired(t);
  await act(app, { group: BEDROOM, set: { on: true } });
  bridge.puts.length = 0;
  await app.post(`${API}/groups`, { name: 'Desk only', type: 'zone', deviceIds: [DESK] });
  const zone = (await app.state()).groups.find((g) => g.name === 'Desk only').id;
  await act(app, { group: zone, set: { brightness: 20 } });
  assert.deepEqual(
    bridge.puts.map((p) => p.path),
    [LIGHT(1)],
  );
});

test('dimming a room goes as one command only while every light in it is on', async (t) => {
  const { app, bridge } = await startPaired(t);
  await act(app, { group: BEDROOM, set: { brightness: 30 } });
  assert.deepEqual(
    bridge.puts.map((p) => p.path),
    [LIGHT(1)],
    'Ceiling is off, so only Desk lamp is sent the brightness',
  );
  await act(app, { device: CEILING, set: { on: true } });
  bridge.puts.length = 0;
  await act(app, { group: BEDROOM, set: { brightness: 30 } });
  assert.deepEqual(bridge.puts, [
    { path: BEDROOM_LIGHTS, body: { dynamics: { duration: 200 }, dimming: { brightness: 30 } } },
  ]);
});

test('actions run in order, and a later one sees what an earlier one did', async (t) => {
  const { app, bridge } = await startPaired(t);
  const res = await act(
    app,
    { device: CEILING, set: { on: true } },
    { group: BEDROOM, set: { brightness: 10 } },
  );
  assert.deepEqual(
    res.body.results.map((r) => [r.action, r.device, r.ok]),
    [
      [0, CEILING, true],
      [1, DESK, true],
      [1, CEILING, true],
    ],
  );
  // The second action finds both lights on, so the room takes it as one command.
  assert.deepEqual(
    bridge.puts.map((p) => p.path),
    [LIGHT(2), BEDROOM_LIGHTS],
  );
});

test('a request with any bad action is refused whole, naming the field, and nothing is sent', async (t) => {
  const { app, bridge } = await startPaired(t);
  const cases = [
    [{}, 'actions'],
    [{ actions: [] }, 'actions'],
    [{ actions: Array.from({ length: 21 }, () => ({ device: DESK, set: { on: true } })) }, 'actions'],
    [{ actions: [{ device: DESK, set: { on: true } }], extra: 1 }, 'extra'],
    [
      {
        actions: [
          { device: DESK, set: { on: true } },
          { device: DESK, set: { brightness: 500 } },
        ],
      },
      'actions[1].set.brightness',
    ],
    [{ actions: [{ device: PLUG, set: { brightness: 50 } }] }, 'actions[0].set.brightness'],
    [{ actions: [{ device: DESK, group: BEDROOM, set: { on: true } }] }, 'actions[0]'],
    [{ actions: [{ device: DESK, set: { on: true }, when: 'now' }] }, 'actions[0].when'],
    [{ actions: [{ device: DESK, set: { color: '#ff0000', kelvin: 3000 } }] }, 'actions[0].set'],
    [{ actions: [{ group: 'all', set: { gradient: ['#ff0000', '#00ff00'] } }] }, 'actions[0].set.gradient'],
    [{ actions: ['on'] }, 'actions[0]'],
  ];
  for (const [body, field] of cases) {
    const res = await app.post(ACTIONS, body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 100));
    assert.equal(res.body.error.code, 'bad_request');
    assert.equal(res.body.error.field, field, JSON.stringify(body).slice(0, 100));
  }
  assert.deepEqual(bridge.puts, []);
});

test('an action naming a device, group or scene that does not exist is 404 and sends nothing', async (t) => {
  const { app, bridge } = await startPaired(t);
  for (const action of [
    { device: 'nope', set: { on: true } },
    { group: 'nope', set: { on: true } },
    { scene: 'nope' },
  ]) {
    const res = await act(app, { device: DESK, set: { on: false } }, action);
    assert.equal(res.status, 404, JSON.stringify(action));
    assert.equal(res.body.error.code, 'not_found');
  }
  assert.deepEqual(bridge.puts, []);
});

test('a light the bridge refuses is reported with its reason; partial failure is still a 200', async (t) => {
  const { app, bridge } = await startPaired(t);
  bridge.forget(2);
  const res = await act(app, { device: CEILING, set: { on: true } });
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, 'device_refused');
  assert.equal(res.body.error.message, 'The bridge refused: Not Found');

  const both = await act(app, { device: DESK, set: { on: false } }, { device: CEILING, set: { on: false } });
  assert.equal(both.status, 200);
  assert.deepEqual(
    both.body.results.map((r) => r.ok),
    [true, false],
  );
});

// ---- devices --------------------------------------------------------------------------

test('renaming a device keeps the name on the server, not the bridge, and logs it', async (t) => {
  const { app, bridge } = await startPaired(t);
  const res = await app.patch(`${API}/devices/${DESK}`, { name: '  Reading   lamp ' });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, 'Reading lamp');
  assert.equal(res.body.id, DESK);
  await app.sync();
  assert.equal((await device(app, DESK)).name, 'Reading lamp', 'the bridge name does not come back');
  assert.deepEqual(bridge.puts, []);
  assert.equal(
    app.logs.filter((l) => /INFO {2}\[hub\] Renamed device device=000000000001 name="Reading lamp"$/.test(l))
      .length,
    1,
  );
});

test('a device patch takes a valid name only', async (t) => {
  const { app } = await startPaired(t);
  for (const [body, field] of [
    [{}, 'name'],
    [{ name: '' }, 'name'],
    [{ name: 'x'.repeat(33) }, 'name'],
    [{ name: '\u001b[2JLamp' }, 'name'],
    [{ name: 'Lamp', kind: 'plug' }, 'kind'],
    [{ name: 'Lamp', state: { on: true } }, 'state'],
  ]) {
    const res = await app.patch(`${API}/devices/${DESK}`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.field, field);
  }
  assert.equal((await app.patch(`${API}/devices/nope`, { name: 'x' })).status, 404);
});

test('deleting a device removes it from the bridge, from its rooms, and from the server', async (t) => {
  const { app, bridge } = await startPaired(t);
  const res = await app.delete(`${API}/devices/${DESK}`);
  assert.deepEqual([res.status, res.body], [204, '']);
  assert.ok(bridge.received.includes(`DELETE /clip/v2/resource/device/${resourceId('device', 1)}`));
  assert.equal(bridge.light(1), undefined);
  const { devices, groups } = await app.state();
  assert.deepEqual(
    devices.map((d) => d.id),
    [CEILING, PLUG],
  );
  assert.deepEqual(groups[0].deviceIds, [CEILING]);
  await app.sync();
  assert.equal((await app.state()).devices.length, 2, 'it does not come back');
  assert.equal((await app.delete(`${API}/devices/${DESK}`)).status, 404);
});

test('a device of an integration that is away is forgotten without asking it', async (t) => {
  const { app, bridge } = await startPaired(t);
  bridge.offline = true;
  await app.sync();
  assert.equal((await app.delete(`${API}/devices/${DESK}`)).status, 204);
  bridge.offline = false;
  assert.ok(bridge.light(1), 'still on the bridge');
});

// ---- groups ---------------------------------------------------------------------------

test('a group is created with a minted id and a Location, and can be changed and deleted', async (t) => {
  const { app } = await startPaired(t);
  const created = await app.post(`${API}/groups`, { name: 'Reading', type: 'zone', deviceIds: [DESK] });
  assert.equal(created.status, 201);
  assert.match(created.body.id, /^[0-9a-f]{12}$/);
  assert.equal(created.headers.get('location'), `${API}/groups/${created.body.id}`);
  assert.deepEqual(created.body, { id: created.body.id, name: 'Reading', type: 'zone', deviceIds: [DESK] });

  const renamed = await app.patch(`${API}/groups/${created.body.id}`, { name: 'Nook' });
  assert.deepEqual(renamed.body, { ...created.body, name: 'Nook' });
  assert.equal((await app.delete(`${API}/groups/${created.body.id}`)).status, 204);
  assert.equal((await app.get(`${API}/groups/${created.body.id}`)).status, 404);
});

test('a light is in at most one room: saving a room takes its lights from the others, but not from zones', async (t) => {
  const { app } = await startPaired(t);
  await app.post(`${API}/groups`, { name: 'Upstairs', type: 'zone', deviceIds: [DESK, CEILING] });
  const office = await app.post(`${API}/groups`, { name: 'Office', type: 'room', deviceIds: [DESK] });
  const byName = Object.fromEntries((await app.state()).groups.map((g) => [g.name, g.deviceIds]));
  assert.deepEqual(byName, { Bedroom: [CEILING], Upstairs: [DESK, CEILING], Office: [DESK] });
  await app.patch(`${API}/groups/${BEDROOM}`, { deviceIds: [DESK, CEILING] });
  assert.deepEqual((await app.get(`${API}/groups/${office.body.id}`)).body.deviceIds, []);
});

test('a group is refused when its fields are wrong, and the server owns its id', async (t) => {
  const { app } = await startPaired(t);
  for (const [body, field] of [
    [{ name: 'X', type: 'floor', deviceIds: [] }, 'type'],
    [{ name: 'X', type: 'room', deviceIds: ['nope'] }, 'deviceIds[0]'],
    [{ name: '', type: 'room', deviceIds: [] }, 'name'],
    [{ id: 'abc', name: 'X', type: 'room', deviceIds: [] }, 'id'],
    [{ name: 'X', type: 'room', deviceIds: [], on: true }, 'on'],
  ]) {
    const res = await app.post(`${API}/groups`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.field, field, JSON.stringify(body));
  }
  assert.equal((await app.patch(`${API}/groups/${BEDROOM}`, { id: 'x' })).status, 400);
  assert.equal((await app.patch(`${API}/groups/nope`, { name: 'x' })).status, 404);
  assert.equal((await app.delete(`${API}/groups/nope`)).status, 404);
});

test('automations and people cannot be saved yet, and integrations are not written here', async (t) => {
  const { app } = await startPaired(t);
  for (const collection of ['automations', 'people', 'integrations']) {
    assert.equal((await app.post(`${API}/${collection}`, { name: 'x' })).status, 404, collection);
  }
  assert.equal((await app.patch(`${API}/integrations/hue`, { name: 'x' })).status, 404);
  assert.equal((await app.delete(`${API}/integrations/hue`)).status, 404);
});

// ---- home -----------------------------------------------------------------------------

test('home settings: defaults, a location kept to a kilometre, and read-only fields refused', async (t) => {
  const { app, dataDir } = await startPaired(t);
  const home = (await app.get(`${API}/home`)).body;
  assert.deepEqual(home, {
    latitude: null,
    longitude: null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    awayDelayMs: 180000,
    occupied: null,
    sunriseAt: null,
    sunsetAt: null,
    tailnetUrl: null,
    version: JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version,
  });
  const res = await app.patch(`${API}/home`, {
    latitude: 43.653226,
    longitude: -79.383184,
    timeZone: 'America/Toronto',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(
    [res.body.latitude, res.body.longitude, res.body.timeZone],
    [43.65, -79.38, 'America/Toronto'],
  );
  app.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'home.json'), 'utf8')).home;
  assert.deepEqual(saved, { latitude: 43.65, longitude: -79.38, timeZone: 'America/Toronto' });

  const refused = await app.patch(`${API}/home`, { version: '9' });
  assert.deepEqual([refused.status, refused.body.error.field], [400, 'version']);
});

// ---- live updates ---------------------------------------------------------------------

test('the stream sends the snapshot first, then each changed document whole', async (t) => {
  const { app } = await startPaired(t);
  const stream = readEvents(`${app.base}${API}/events`);
  t.after(() => stream.close());
  const res = await stream.opened;
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  assert.equal(res.headers['content-security-policy'], "frame-ancestors 'none'");
  await until(() => stream.events.length > 0);
  assert.deepEqual(stream.events[0], { event: 'state', data: await app.state() });

  await act(app, { device: DESK, set: { brightness: 20 } });
  const group = (await app.post(`${API}/groups`, { name: 'Nook', type: 'zone', deviceIds: [] })).body;
  await app.delete(`${API}/groups/${group.id}`);
  await app.patch(`${API}/home`, { awayDelayMs: 600000 });
  await until(() => stream.changes().length >= 4);

  const [light, created, deleted, home] = stream.changes();
  assert.deepEqual(light, { type: 'devices', id: DESK, value: await device(app, DESK) });
  assert.equal(light.value.state.brightness, 20);
  assert.deepEqual(created, { type: 'groups', id: group.id, value: group });
  assert.deepEqual(deleted, { type: 'groups', id: group.id, value: null });
  assert.deepEqual(home, { type: 'home', value: (await app.get(`${API}/home`)).body });
});

test('the stream tells of a light the bridge changes, of one it loses, and of the integration', async (t) => {
  const { app, bridge } = await startPaired(t);
  const stream = readEvents(`${app.base}${API}/events`);
  t.after(() => stream.close());
  await stream.opened;
  // Pushed by the bridge's event stream: nothing reads the bridge.
  bridge.update(2, { on: { on: true } });
  await until(() => stream.changes().length >= 1);
  assert.deepEqual(stream.changes()[0].id, CEILING);
  assert.equal(stream.changes()[0].value.state.on, true);

  bridge.offline = true;
  await app.sync();
  await until(() => stream.changes().some((c) => c.type === 'integrations'));
  const hue = stream.changes().find((c) => c.type === 'integrations');
  assert.deepEqual([hue.id, hue.value.status], ['hue', 'unreachable']);
  await until(() => stream.changes().filter((c) => c.type === 'devices').length >= 3);
  const lastOf = (id) => stream.changes().findLast((c) => c.id === id).value;
  assert.deepEqual([lastOf(DESK).reachable, lastOf(CEILING).reachable], [false, false]);
});

test('a deleted device is sent as null, and so is the room it left, changed', async (t) => {
  const { app } = await startPaired(t);
  const stream = readEvents(`${app.base}${API}/events`);
  t.after(() => stream.close());
  await stream.opened;
  await app.delete(`${API}/devices/${CEILING}`);
  await until(() => stream.changes().length >= 2);
  assert.deepEqual(stream.changes().slice(0, 2), [
    { type: 'devices', id: CEILING, value: null },
    { type: 'groups', id: BEDROOM, value: { id: BEDROOM, name: 'Bedroom', type: 'room', deviceIds: [DESK] } },
  ]);
});

test('an idle stream gets a comment line every 15 seconds, so phones keep it open', async (t) => {
  const clock = new FakeClock();
  const { app } = await startPaired(t, { clock });
  const stream = readEvents(`${app.base}${API}/events`);
  t.after(() => stream.close());
  await stream.opened;
  await until(() => stream.events.length > 0);
  clock.advance(14_999);
  clock.advance(1);
  await until(() => stream.events.some((e) => e.comment === 'ping'));
  assert.deepEqual(stream.events.at(-1), { comment: 'ping' });
  clock.advance(15_000);
  await until(() => stream.events.filter((e) => e.comment === 'ping').length === 2);
});
