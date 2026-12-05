// Scenes end to end against a fake bridge: capture, recall, the scene document's rules, and what
// deleting a group or a device does to scenes.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeBridge } from '../support/fake-bridge.js';
import { resourceId } from '../support/fake-hue-resources.js';
import { API, startTestApp } from '../support/test-app.js';
import { tick } from '../support/wait.js';

const DESK = '000000000001';
const CEILING = '000000000002';
const BEDROOM = '000000000004';
const LIGHT = (n) => `/clip/v2/resource/light/${resourceId('light', n)}`;

async function startPaired(t, { dataDir } = {}) {
  const bridge = new FakeBridge();
  await bridge.start();
  t.after(() => bridge.stop());
  if (!dataDir) {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  }
  const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
  const app = await startTestApp({ dataDir });
  t.after(() => app.stop());
  return { app, bridge, dataDir };
}

const act = (app, ...actions) => app.post(`${API}/actions`, { actions });
const state = async (app, id) => (await app.get(`${API}/devices/${id}`)).body.state;
/** Lets the bridge's own report of a command arrive, so what is read next is what the bridge holds. */
const settle = () => tick(30);

test('a scene saved straight after a change holds the new values, and recalling it brings them back', async (t) => {
  const { app, bridge } = await startPaired(t);
  await act(
    app,
    { device: CEILING, set: { on: true, kelvin: 2500, brightness: 70 } },
    { device: DESK, set: { color: '#0000ff', brightness: 30 } },
  );
  const created = await app.post(`${API}/scenes`, { name: ' Reading ', groupId: BEDROOM });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('location'), `${API}/scenes/${created.body.id}`);
  assert.deepEqual(created.body, {
    id: created.body.id,
    name: 'Reading',
    groupId: BEDROOM,
    states: {
      [DESK]: { on: true, brightness: 30, color: '#0000ff' },
      [CEILING]: { on: true, brightness: 70, kelvin: 2500 },
    },
  });

  await settle();
  await act(app, { device: DESK, set: { kelvin: 6500 } }, { device: CEILING, set: { on: false } });
  bridge.puts.length = 0;
  const recalled = await act(app, { scene: created.body.id, transitionMs: 3000 });
  assert.deepEqual(recalled.body.results, [
    { action: 0, device: DESK, ok: true },
    { action: 0, device: CEILING, ok: true },
  ]);
  assert.deepEqual(
    bridge.puts.map(({ path: where, body }) => [where, body.dynamics.duration, body.on?.on, body.dimming]),
    [
      [LIGHT(1), 3000, true, { brightness: 30 }],
      [LIGHT(2), 3000, true, { brightness: 70 }],
    ],
  );
  assert.equal((await state(app, CEILING)).kelvin, 2500);
  assert.equal((await state(app, DESK)).kelvin, null, 'the desk shows a colour again');
  assert.ok(app.logs.some((l) => /Changed lights origin=api scene=/.test(l)));
});

test('a recall without a fade of its own takes 400 ms, and a scene of "all" captures every light', async (t) => {
  const { app, bridge } = await startPaired(t);
  const scene = (await app.post(`${API}/scenes`, { name: 'Evening', groupId: 'all' })).body;
  assert.deepEqual(Object.keys(scene.states), [DESK, CEILING], 'never the plug');
  assert.deepEqual(scene.states[CEILING], { on: false });
  bridge.puts.length = 0;
  await act(app, { scene: scene.id });
  assert.deepEqual(
    bridge.puts.map((put) => put.body.dynamics.duration),
    bridge.puts.map(() => 400),
  );
});

test('two scenes recalled 200 ms apart leave every light in the second', async (t) => {
  const { app } = await startPaired(t);
  await act(app, { device: CEILING, set: { on: true, brightness: 20 } });
  const dim = (await app.post(`${API}/scenes`, { name: 'Dim', groupId: BEDROOM })).body;
  await act(app, { group: BEDROOM, set: { brightness: 90 } });
  const bright = (await app.post(`${API}/scenes`, { name: 'Bright', groupId: BEDROOM })).body;
  const first = act(app, { scene: dim.id });
  await tick(200);
  await Promise.all([first, act(app, { scene: bright.id })]);
  await settle();
  assert.deepEqual([(await state(app, DESK)).brightness, (await state(app, CEILING)).brightness], [90, 90]);
});

test('renaming a scene keeps its states; "states": null captures again, keeping an unreachable light as it was', async (t) => {
  const { app, bridge } = await startPaired(t);
  await act(app, { device: CEILING, set: { on: true, brightness: 40 } });
  const scene = (await app.post(`${API}/scenes`, { name: 'Night', groupId: BEDROOM })).body;
  await settle();

  const renamed = await app.patch(`${API}/scenes/${scene.id}`, { name: 'Late' });
  assert.deepEqual(renamed.body, { ...scene, name: 'Late' });

  bridge.setReachable(2, false);
  for (let i = 0; i < 100 && (await app.get(`${API}/devices/${CEILING}`)).body.reachable; i++) await tick(5);
  await act(app, { device: DESK, set: { brightness: 10 } });
  const recaptured = await app.patch(`${API}/scenes/${scene.id}`, { states: null });
  assert.equal(recaptured.body.name, 'Late');
  assert.equal(recaptured.body.states[DESK].brightness, 10);
  assert.deepEqual(recaptured.body.states[CEILING], scene.states[CEILING]);

  const fresh = (await app.post(`${API}/scenes`, { name: 'Fresh', groupId: BEDROOM })).body;
  assert.deepEqual(Object.keys(fresh.states), [DESK], 'an unreachable light is left out of a new scene');
});

test('a scene is refused when its fields are wrong, naming the field, and the server owns its id', async (t) => {
  const { app } = await startPaired(t);
  const refused = async (body, field) => {
    const res = await app.post(`${API}/scenes`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.field, field, JSON.stringify(res.body));
  };
  await refused({ name: '', groupId: BEDROOM }, 'name');
  await refused({ name: 'x', groupId: 'nowhere' }, 'groupId');
  await refused({ id: 'abc', name: 'x', groupId: BEDROOM }, 'id');
  await refused({ name: 'x', groupId: BEDROOM, colour: 1 }, 'colour');
  await refused({ name: 'x', groupId: BEDROOM, states: { nope: { on: true } } }, 'states.nope');
  await refused(
    { name: 'x', groupId: BEDROOM, states: { [DESK]: { on: true, transitionMs: 10 } } },
    `states.${DESK}.transitionMs`,
  );
  await refused(
    { name: 'x', groupId: BEDROOM, states: { [DESK]: { loop: { colors: ['#ff0000'], periodMs: 6000 } } } },
    `states.${DESK}.loop.colors`,
  );
  const given = await app.post(`${API}/scenes`, {
    name: 'Given',
    groupId: BEDROOM,
    states: { [DESK]: { on: true, color: '#FF0000' }, [CEILING]: { on: false } },
  });
  assert.equal(given.status, 201);
  assert.deepEqual(given.body.states[DESK], { on: true, color: '#ff0000' });
  const badRecall = await act(app, { scene: given.body.id, transitionMs: -1 });
  assert.deepEqual([badRecall.status, badRecall.body.error.field], [400, 'actions[0].transitionMs']);
  assert.equal((await act(app, { scene: 'nope' })).status, 404);
});

test('deleting a group deletes its scenes, and deleting a device takes it out of every scene', async (t) => {
  const { app } = await startPaired(t);
  const room = (await app.post(`${API}/scenes`, { name: 'Room', groupId: BEDROOM })).body;
  const home = (await app.post(`${API}/scenes`, { name: 'Home', groupId: 'all' })).body;
  assert.equal((await app.delete(`${API}/devices/${DESK}`)).status, 204);
  assert.deepEqual(Object.keys((await app.get(`${API}/scenes/${home.id}`)).body.states), [CEILING]);
  assert.equal((await app.delete(`${API}/groups/${BEDROOM}`)).status, 204);
  assert.equal((await app.get(`${API}/scenes/${room.id}`)).status, 404);
  assert.deepEqual(
    (await app.get(`${API}/scenes`)).body.scenes.map((s) => s.id),
    [home.id],
  );
  assert.equal((await app.delete(`${API}/scenes/${home.id}`)).status, 204);
  assert.deepEqual((await app.get(`${API}/scenes`)).body.scenes, []);
  assert.ok(app.logs.some((l) => /INFO {2}\[home\] Deleted scene/.test(l)));
});

test('scenes are kept in home.json and are there after a restart', async (t) => {
  const first = await startPaired(t);
  const scene = (await first.app.post(`${API}/scenes`, { name: 'Kept', groupId: BEDROOM })).body;
  first.app.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(first.dataDir, 'home.json'), 'utf8'));
  assert.deepEqual(saved.scenes, [scene]);
  await first.app.stop();
  const second = await startPaired(t, { dataDir: first.dataDir });
  assert.deepEqual((await second.app.state()).scenes, [scene]);
});
