// The Hue driver on the bridge's v2 API, end to end against FakeBridge: the move from v1 ids, the
// event stream, room commands, gradients and effects.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeBridge } from '../support/fake-bridge.js';
import { FakeClock } from '../support/fake-clock.js';
import { resourceId } from '../support/fake-hue-resources.js';
import { API, startTestApp } from '../support/test-app.js';
import { tick, until } from '../support/wait.js';

const ACTIONS = `${API}/actions`;
const LIGHT = (n) => `/clip/v2/resource/light/${resourceId('light', n)}`;
const act = (app, ...actions) => app.post(ACTIONS, { actions });

/** A data folder paired with this bridge, holding `home` as home.json if given. */
function dataFolder(t, bridge, home) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
  if (home) fs.writeFileSync(path.join(dataDir, 'home.json'), JSON.stringify(home));
  return dataDir;
}

async function startBridge(t, options, port) {
  const bridge = new FakeBridge(options);
  await bridge.start(port);
  t.after(() => bridge.stop());
  return bridge;
}

async function startPaired(t, bridgeOptions, { clock } = {}) {
  const bridge = await startBridge(t, bridgeOptions);
  const app = await startTestApp({ dataDir: dataFolder(t, bridge), clock });
  t.after(() => app.stop());
  return { app, bridge };
}

// ---- from v1 ids to v2 ids ----------------------------------------------------------------

/** What phase 2 saved for one light: v1 light number as native id, the address from its uniqueid. */
const v1Device = (id, name, number, address, kind = 'light') => ({
  id,
  name,
  kind,
  integration: 'hue',
  nativeId: String(number),
  address,
  parent: null,
  capabilities: { on: { type: 'boolean' } },
});
const MAC = (n) => `zigbee:00178801000000${n.toString(16).padStart(2, '0')}`;

test('every light keeps its id, name and rooms when the driver moves from v1 to v2 ids, and rooms are not imported again', async (t) => {
  const bridge = await startBridge(t, {
    lights: {
      1: { name: 'Desk lamp', on: true },
      2: { name: 'Sofa lamp ', on: false },
      3: { name: 'Hall', kind: 'ambiance', reachable: false },
      4: { name: 'Kettle', kind: 'plug' },
      5: { name: 'Pendant', on: true },
      6: { name: 'Pendant', on: true, sharesDeviceWith: 5 },
    },
    rooms: {
      1: { name: 'Living room', lights: [1, 2, 5, 6] },
      2: { name: 'Hall', lights: [3, 4] },
      3: { name: 'Spare room', lights: [] },
    },
  });
  // As phase 2 left it: v1 numbers, the names a person chose, the bridge rooms imported once and changed since.
  const groups = [
    { id: 'aaaaaaaa0001', name: 'Living room', type: 'room', deviceIds: ['d00000000001', 'd00000000002'] },
    { id: 'aaaaaaaa0002', name: 'Hall', type: 'room', deviceIds: ['d00000000003', 'd00000000004'] },
    { id: 'aaaaaaaa0004', name: 'Ceiling', type: 'zone', deviceIds: ['d00000000005', 'd00000000006'] },
  ];
  const home = {
    devices: [
      v1Device('d00000000001', 'Reading lamp', 1, MAC(1)),
      v1Device('d00000000002', 'Sofa lamp', 2, MAC(2)),
      v1Device('d00000000003', 'Hall', 3, MAC(3)),
      v1Device('d00000000004', 'Kettle', 4, MAC(4), 'plug'),
      v1Device('d00000000005', 'Pendant up', 5, `${MAC(5)}/1`),
      v1Device('d00000000006', 'Pendant down', 6, `${MAC(5)}/2`),
    ],
    groups,
    runtime: { imported: ['hue'] },
  };
  const dataDir = dataFolder(t, bridge, home);
  const app = await startTestApp({ dataDir });
  t.after(() => app.stop());

  const state = await app.state();
  assert.deepEqual(
    state.devices.map((d) => [d.id, d.name, d.kind, d.reachable]),
    [
      ['d00000000001', 'Reading lamp', 'light', true],
      ['d00000000002', 'Sofa lamp', 'light', true],
      ['d00000000003', 'Hall', 'light', false],
      ['d00000000004', 'Kettle', 'plug', true],
      ['d00000000005', 'Pendant up', 'light', true],
      ['d00000000006', 'Pendant down', 'light', true],
    ],
  );
  assert.deepEqual(state.groups, groups, 'the rooms as they were, and the empty bridge room not added');
  app.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'home.json'), 'utf8'));
  assert.deepEqual(
    saved.devices.map((d) => [d.id, d.nativeId, d.address]),
    [1, 2, 3, 4, 5, 6].map((n) => [
      home.devices[n - 1].id,
      resourceId('light', n),
      home.devices[n - 1].address,
    ]),
  );
  assert.deepEqual(saved.runtime, { imported: ['hue'] });
  assert.equal(app.logs.filter((l) => /Found device|Imported rooms/.test(l)).length, 0);

  // A command reaches the light under its new id.
  assert.equal((await act(app, { device: 'd00000000002', set: { on: true } })).status, 200);
  assert.deepEqual(
    bridge.puts.map((p) => p.path),
    [LIGHT(2)],
  );
});

test('a new install takes names from the bridge tidied, imports its rooms once, and has no grouped_light for an empty room', async (t) => {
  const { app } = await startPaired(t, {
    lights: { 1: { name: 'Sofa lamp ' }, 2: { name: 'Desk' } },
    rooms: { 1: { name: 'Lounge', lights: [1] }, 2: { name: 'Spare room', lights: [] } },
    zones: { 1: { name: 'Reading', lights: [1, 2] } },
  });
  const { devices, groups } = await app.state();
  assert.deepEqual(
    devices.map((d) => d.name),
    ['Sofa lamp', 'Desk'],
  );
  assert.deepEqual(
    groups.map((g) => [g.name, g.type, g.deviceIds.length]),
    [
      ['Lounge', 'room', 1],
      ['Spare room', 'room', 0],
      ['Reading', 'zone', 2],
    ],
  );
});

// ---- the event stream -------------------------------------------------------------------

test('changes made elsewhere arrive by the event stream, without reading the bridge', async (t) => {
  const { app, bridge } = await startPaired(t);
  const reads = () => bridge.received.filter((r) => r === 'GET /clip/v2/resource').length;
  const before = reads();
  bridge.update(1, { dimming: { brightness: 12 } });
  let desk;
  for (let i = 0; i < 200 && desk?.state.brightness !== 12; i++) {
    desk = (await app.state()).devices[0];
    await tick(5);
  }
  assert.equal(desk.state.brightness, 12);
  bridge.setReachable(1, false);
  for (let i = 0; i < 200 && desk.reachable; i++) {
    desk = (await app.state()).devices[0];
    await tick(5);
  }
  assert.equal(desk.reachable, false);
  assert.equal(reads(), before);
});

test('a light deleted in the Hue app stays listed, unreachable', async (t) => {
  const { app, bridge } = await startPaired(t);
  bridge.removeLight(2);
  let ceiling;
  for (let i = 0; i < 200 && ceiling?.reachable !== false; i++) {
    ceiling = (await app.state()).devices[1];
    await tick(5);
  }
  assert.deepEqual([ceiling.name, ceiling.reachable], ['Ceiling', false]);
});

test('the stream survives a bridge restart: retried after 2 s, then 4, read in full when back, logged once each way', async (t) => {
  const clock = new FakeClock();
  const bridge = await startBridge(t);
  const port = Number(bridge.address.split(':')[1]);
  const app = await startTestApp({ dataDir: dataFolder(t, bridge), clock });
  t.after(() => app.stop());
  const hue = async () => (await app.state()).integrations[0];
  await until(() => bridge.streams === 1);

  await bridge.stop();
  for (let i = 0; i < 200 && (await hue()).status !== 'unreachable'; i++) await tick(5);
  assert.equal((await hue()).status, 'unreachable');
  for (const wait of [2000, 4000]) {
    const tries = bridge.received.length;
    clock.advance(wait);
    await tick(20);
    assert.equal(bridge.received.length, tries, 'nothing answers while it is down');
  }

  bridge.light(1).on.on = false;
  await bridge.start(port);
  clock.advance(8000);
  for (let i = 0; i < 200 && (await hue()).status !== 'ok'; i++) await tick(5);
  assert.equal((await hue()).status, 'ok');
  await until(() => bridge.streams === 1);
  assert.equal((await app.state()).devices[0].state.on, false, 'what changed while it was down is read');

  bridge.update(1, { on: { on: true } });
  for (let i = 0; i < 200 && !(await app.state()).devices[0].state.on; i++) await tick(5);
  assert.equal((await app.state()).devices[0].state.on, true, 'and the new stream is listened to');
  assert.equal(app.logs.filter((l) => /WARN {2}\[hue\] Bridge requests started failing/.test(l)).length, 1);
  assert.equal(app.logs.filter((l) => /INFO {2}\[hue\] Bridge requests work again/.test(l)).length, 1);
});

test('stopping the app closes the event stream', async (t) => {
  const bridge = await startBridge(t);
  const app = await startTestApp({ dataDir: dataFolder(t, bridge) });
  await until(() => bridge.streams === 1);
  assert.equal(bridge.streams, 1);
  await app.stop();
  await until(() => bridge.streams === 0);
  assert.equal(bridge.streams, 0);
});

// ---- writing --------------------------------------------------------------------------

test('"All off" with some lights already off sends one grouped_light command', async (t) => {
  const { app, bridge } = await startPaired(t, {
    lights: { 1: { name: 'A', on: true }, 2: { name: 'B', on: false }, 3: { name: 'C', on: true } },
    rooms: { 1: { name: 'Den', lights: [1, 2] } },
  });
  const res = await act(app, { group: 'all', set: { on: false } });
  assert.deepEqual(
    res.body.results.map((r) => r.ok),
    [true, true, true],
  );
  assert.deepEqual(bridge.puts, [
    {
      path: `/clip/v2/resource/grouped_light/${resourceId('grouped_light', 0)}`,
      body: { dynamics: { duration: 200 }, on: { on: false } },
    },
  ]);
  assert.ok([1, 2, 3].every((n) => bridge.light(n).on.on === false));
});

test('a gradient, its style and a lamp effect are sent and served; a colour ends the effect', async (t) => {
  const { app, bridge } = await startPaired(t, {
    lights: {
      1: {
        name: 'TV strip',
        on: true,
        mirek: null,
        gradient: {
          points: [
            { x: 0.7006, y: 0.2993 },
            { x: 0.1724, y: 0.7468 },
          ],
          capable: 5,
        },
        effects: ['candle', 'fire'],
      },
    },
    rooms: {},
  });
  const strip = (await app.state()).devices[0];
  assert.deepEqual(strip.capabilities.gradient, { type: 'list', of: { type: 'color' }, min: 2, max: 5 });
  assert.deepEqual(strip.capabilities.effect, { type: 'enum', values: ['none', 'candle', 'fire'] });
  assert.deepEqual(strip.state.gradient, ['#ff0000', '#00ff00']);

  const gradient = ['#0000ff', '#ff0000', '#00ff00'];
  assert.equal(
    (await act(app, { device: strip.id, set: { gradient, gradientStyle: 'mirror' } })).status,
    200,
  );
  assert.deepEqual(bridge.puts[0].body.gradient.mode, 'interpolated_palette_mirrored');
  assert.equal(bridge.puts[0].body.gradient.points.length, 3);
  assert.equal((await act(app, { device: strip.id, set: { effect: 'candle' } })).status, 200);
  assert.deepEqual(bridge.puts[1].body.effects_v2, { action: { effect: 'candle' } });
  for (let i = 0; i < 200 && bridge.light(1).effects_v2.status.effect !== 'candle'; i++) await tick(5);
  assert.equal((await app.get(`${API}/devices/${strip.id}`)).body.state.effect, 'candle');

  assert.equal((await act(app, { device: strip.id, set: { color: '#ff0000' } })).status, 200);
  assert.deepEqual(bridge.puts[2].body.effects_v2, { action: { effect: 'no_effect' } });
  const served = (await app.get(`${API}/devices/${strip.id}`)).body.state;
  assert.deepEqual([served.color, served.gradient, served.effect], ['#ff0000', null, 'none']);
});
