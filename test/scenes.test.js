import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hexToXy } from '../src/color.js';
import { goveeDriver } from '../src/drivers/govee.js';
import { fakeLamp, startApp, stubDriver, until, wait } from './fakes.js';

const ids = async (device) =>
  Promise.all(['Desk lamp', 'Ceiling', 'Shelf'].map(async (n) => (await device(n)).id));
const last = (bridge, id) => bridge.puts.findLast((put) => put.id === id).body;

test('a scene gives each light its own look, at the scene’s share of its brightness', async (t) => {
  const { api, device, bridge } = await startApp(t);
  const [desk, ceiling, shelf] = await ids(device);
  const lights = [
    { device: desk, set: { on: true, brightness: 80, color: '#00ff00' } },
    { device: ceiling, set: { on: true, brightness: 100, kelvin: 1000 } }, // warmer than it goes
    { device: shelf, set: { on: false } },
    { device: 'gone', set: { on: true } },
  ];
  const made = await api('POST', '/scenes', { name: 'Evening', group: 'all', brightness: 50, lights });
  assert.equal(made.status, 201);
  assert.equal(made.body.lights.length, 3); // a light that is not there is not kept
  assert.equal(made.body.lights[1].set.kelvin, 2000); // and a look is kept as its light can show it
  const { body } = await api('POST', `/scenes/${made.body.id}/play`);
  assert.deepEqual(
    body.results.map((result) => result.ok),
    [true, true, true],
  );
  assert.deepEqual(last(bridge, 'light-1').color.xy, hexToXy('#00ff00'));
  assert.deepEqual(last(bridge, 'light-1').dimming, { brightness: 40 });
  assert.deepEqual(last(bridge, 'light-2').on, { on: true });
  assert.deepEqual(last(bridge, 'light-2').dimming, { brightness: 50 });
  assert.deepEqual(last(bridge, 'light-2').color_temperature, { mirek: 500 });
  assert.deepEqual(last(bridge, 'light-3').on, { on: false });
});

test('a scene that moves hands its colours on, outside the history, until a light gets another look', async (t) => {
  const { api, state, device, bridge, act } = await startApp(t, { pace: () => 30 });
  const [desk, , shelf] = await ids(device);
  const [red, blue] = ['#ff0000', '#0000ff'];
  const lights = [
    { device: desk, set: { on: true, color: red } },
    { device: shelf, set: { on: true, color: blue } },
  ];
  const scene = { name: 'Drift', group: 'all', colors: [red, blue], dynamic: { speed: 50 }, lights };
  const { id } = (await api('POST', '/scenes', scene)).body;
  await api('POST', `/scenes/${id}/play`);
  const faded = (hex) => (put) =>
    put.id === 'light-1' && put.body.dynamics.duration === 30 && put.body.color?.xy.x === hexToXy(hex).x;
  await until(() => bridge.puts.some(faded(blue)) && bridge.puts.some(faded(red)));
  assert.equal((await state()).scenes[0].playing, true);
  const { history } = (await api('GET', `/history?device=${desk}`)).body;
  assert.deepEqual(
    history.map((entry) => [entry.what, entry.by]),
    [['command', 'scene "Drift"']],
  );
  await act({ device: desk, set: { color: '#00ff00' } });
  assert.equal((await state()).scenes[0].playing, false);
  await wait(100); // a step that was on its way to the other light may still land
  const sent = bridge.puts.length;
  await wait(120);
  assert.equal(bridge.puts.length, sent);
  // What the hand set is the last thing its light was sent.
  assert.deepEqual(last(bridge, 'light-1').color.xy, hexToXy('#00ff00'));
});

/** A scene of two lights whose colours move, and how many of its steps a light has been sent. */
const PACE = 40;
const drift = (group, desk, shelf) => ({
  name: 'Drift',
  group,
  colors: ['#ff0000', '#0000ff'],
  dynamic: { speed: 50 },
  lights: [
    { device: desk, set: { on: true, color: '#ff0000' } },
    { device: shelf, set: { on: true, color: '#0000ff' } },
  ],
});
const steps = (bridge, id) =>
  bridge.puts.filter((put) => put.id === id && put.body.dynamics?.duration === PACE).length;

test('a scene played twice at once, or stopped while it starts, is still stopped by a stop', async (t) => {
  const { api, state, device, bridge, act } = await startApp(t, { pace: () => PACE });
  const [desk, , shelf] = await ids(device);
  const { id } = (await api('POST', '/scenes', drift('all', desk, shelf))).body;
  await Promise.all([api('POST', `/scenes/${id}/play`), api('POST', `/scenes/${id}/play`)]);
  await api('POST', `/scenes/${id}/stop`);
  await wait(PACE * 2); // a step on its way may still land
  const sent = steps(bridge, 'light-1');
  await wait(PACE * 6);
  assert.equal(steps(bridge, 'light-1'), sent);
  // A stop that comes while the lights are still being set is not undone by what was starting.
  const playing = api('POST', `/scenes/${id}/play`);
  await wait(1);
  await api('POST', `/scenes/${id}/stop`);
  await playing;
  await wait(PACE * 6);
  assert.equal((await state()).scenes[0].playing, false);
  assert.equal(steps(bridge, 'light-1'), sent);
  // Nor does it start to move over another look that a hand gives one of its lights meanwhile.
  const again = api('POST', `/scenes/${id}/play`);
  await wait(1);
  await act({ device: desk, set: { color: '#00ff00' } });
  await again;
  await wait(PACE * 6);
  assert.equal((await state()).scenes[0].playing, false);
  assert.equal(steps(bridge, 'light-1'), sent);
});

test('a light switched off and on again by a hand elsewhere ends the scene that moves it', async (t) => {
  const { api, state, device, bridge } = await startApp(t, { pace: () => 60_000 });
  const [desk, , shelf] = await ids(device);
  const { id } = (await api('POST', '/scenes', drift('all', desk, shelf))).body;
  await api('POST', `/scenes/${id}/play`);
  await wait(3100); // what a light reports just after a command from here is no hand's
  // A dimmer switch: off, then on again in a white of its own.
  bridge.push({ id: 'light-1', type: 'light', on: { on: false } });
  const white = { mirek: 370, mirek_valid: true };
  bridge.push({ id: 'light-1', type: 'light', on: { on: true }, color_temperature: white });
  await until(async () => (await device('Desk lamp')).state.kelvin);
  assert.equal((await state()).scenes[0].playing, false);
});

/** The server with a Govee floor lamp (a fake one) beside the bridge's lights, and the ids of the lamp and
 *  its ripple and ring. */
async function withLamp(t, options) {
  const lamp = await fakeLamp();
  t.after(() => lamp.close());
  const log = { info() {}, warn() {} };
  const govee = goveeDriver({ config: {}, save() {}, log, net: lamp.net });
  const extraDrivers = [govee, ...(options.extraDrivers ?? [])];
  const app = await startApp(t, { ...options, extraDrivers });
  await app.api('POST', '/integrations/govee/scan', {});
  const named = ['Floor lamp', 'Floor lamp ripple', 'Floor lamp ring'];
  const parts = await until(async () => {
    const { devices } = await app.state();
    const found = named.map((name) => devices.find((each) => each.name === name && each.reachable)?.id);
    return found.every(Boolean) && found;
  });
  return { ...app, lamp, parts };
}
const lampScene = ([whole, ripple, ring], name, [a, b], dynamic = null) => ({
  ...{ name, group: 'all', colors: dynamic ? [a, b] : [], dynamic },
  lights: [
    { device: whole, set: { on: true, brightness: 80 } },
    { device: ripple, set: { on: true, color: a } },
    { device: ring, set: { on: true, color: b } },
  ],
});

test('a scene tapped while another is still setting the floor lamp takes over, and moves', async (t) => {
  const { api, state, parts } = await withLamp(t, { pace: () => 2000 });
  const still = (await api('POST', '/scenes', lampScene(parts, 'Red', ['#ff0000', '#ff0000']))).body;
  const spin = lampScene(parts, 'Spin', ['#00ff00', '#0000ff'], { speed: 50 });
  const moving = (await api('POST', '/scenes', spin)).body;
  const first = api('POST', `/scenes/${still.id}/play`);
  await wait(30); // the lamp is still being given the first scene's looks, a part after another
  await Promise.all([first, api('POST', `/scenes/${moving.id}/play`)]);
  assert.equal((await state()).scenes.find((each) => each.id === moving.id).playing, true);
  await api('POST', `/scenes/${moving.id}/stop`);
});

test('a light switched off while a scene sets the floor lamp leaves the lamp its whole look', async (t) => {
  const { api, act, device, lamp, parts } = await withLamp(t, {});
  const desk = (await device('Desk lamp')).id;
  const scene = lampScene(parts, 'Evening', ['#ff0000', '#0000ff']);
  scene.lights.push({ device: desk, set: { on: true, color: '#00ff00' } });
  const { id } = (await api('POST', '/scenes', scene)).body;
  const playing = api('POST', `/scenes/${id}/play`);
  await wait(30); // the lamp is still being given its looks, a part after another
  await act({ device: desk, set: { on: false } }); // a hand, or a presence rule, on another light
  await playing;
  await until(() => lamp.frames().includes('5 44 2 1 0 0 255 0 0 255'), 1000); // the ring blue: all one look
});

test('a scene that moves the floor lamp’s parts ends when the lamp is switched off at its button', async (t) => {
  const { api, state, lamp, parts } = await withLamp(t, { pace: () => 200 });
  const spin = lampScene(parts, 'Spin', ['#00ff00', '#0000ff'], { speed: 50 });
  const { id } = (await api('POST', '/scenes', spin)).body;
  await api('POST', `/scenes/${id}/play`);
  lamp.status.onOff = 0;
  await wait(3100); // a lamp reports its old power for a moment after a command
  await api('POST', '/integrations/govee/scan', {}); // it is asked what it shows
  await until(async () => !(await state()).scenes[0].playing);
});

test('a light that has left the room is not moved by the room’s scene', async (t) => {
  const { api, device, bridge } = await startApp(t, { pace: () => PACE });
  const [desk, , shelf] = await ids(device);
  const room = (await api('POST', '/groups', { name: 'Office', deviceIds: [desk, shelf] })).body;
  const { id } = (await api('POST', '/scenes', drift(room.id, desk, shelf))).body;
  await api('POST', '/groups', { name: 'Hall', deviceIds: [desk] }); // the desk lamp leaves the Office
  await api('POST', `/scenes/${id}/play`);
  await wait(PACE * 6);
  assert.equal(steps(bridge, 'light-1'), 0);
  await api('POST', `/scenes/${id}/stop`);
});

test('a written scene is fitted to the lights, and the writer is told nothing that names them', async (t) => {
  const writer = stubDriver('claude');
  let asked;
  writer.write = async (wish) => {
    asked = wish;
    const look = { on: true, brightness: 140, kelvin: null, color: null, segments: null, effect: null };
    return {
      colors: ['#ff8800', 'orange'],
      lights: [
        { ...look, light: 'l1', color: '#ff8800', kelvin: 3000 },
        { ...look, light: 'l2', color: '#ff8800', kelvin: 9000 }, // a white bulb
        { ...look, light: 'l3', on: false },
        { ...look, light: 'l9' },
      ],
    };
  };
  const { api, device, dir } = await startApp(t, { extraDrivers: [writer] });
  const [desk, ceiling, shelf] = await ids(device);
  const wish = { group: 'all', about: 'Sunset', colors: ['#ff8800'] };
  const { status, body } = await api('POST', '/scenes/draft', wish);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    colors: ['#ff8800'],
    lights: [
      { device: desk, set: { on: true, brightness: 100, color: '#ff8800' } },
      { device: ceiling, set: { on: true, brightness: 100, kelvin: 6535 } },
      { device: shelf, set: { on: false } },
    ],
  });
  assert.deepEqual(asked.lights[1], {
    ...{ key: 'l2', name: 'Ceiling', model: 'Hue color lamp · LCT015', brightness: true },
    ...{ white: [2000, 6535], colour: false, segments: 0, effects: [] },
  });
  // No id of the server's, no hardware address, nothing of where the server keeps its files.
  const told = JSON.stringify(asked);
  for (const secret of [desk, '00:17:88', 'light-1', dir]) assert.ok(!told.includes(secret), secret);
});

test('a written scene that has the floor lamp off gives its parts no look', async (t) => {
  const writer = stubDriver('claude');
  writer.write = async ({ lights }) => {
    const key = (name) => lights.find((each) => each.name === name).key;
    const look = { on: true, brightness: 50, kelvin: null, color: null, segments: null, effect: null };
    return {
      colors: ['#ff0000', '#0000ff'],
      lights: [
        { ...look, light: key('Floor lamp'), on: false },
        { ...look, light: key('Floor lamp ripple'), color: '#ff0000' },
        { ...look, light: key('Floor lamp ring'), color: '#0000ff' },
      ],
    };
  };
  const { api, parts } = await withLamp(t, { extraDrivers: [writer] });
  const { body } = await api('POST', '/scenes/draft', { group: 'all', about: 'The lamp off' });
  assert.deepEqual(body.lights, [{ device: parts[0], set: { on: false } }]); // a lit part would light it
});

test('without a scene writer, asking for a written scene says so', async (t) => {
  const { api } = await startApp(t);
  const { status, body } = await api('POST', '/scenes/draft', { group: 'all', about: 'Sunset' });
  assert.deepEqual([status, body.error.code], [503, 'not_set_up']);
});

test('a press shows a saved scene, a hold keeps the lights as they are in it, and both go with the scene', async (t) => {
  const zigbee = stubDriver();
  const { api, act, device, state } = await startApp(t, { extraDrivers: [zigbee] });
  const [desk, , shelf] = await ids(device);
  const press = { type: 'event', values: ['single_button_1', 'long_button_1'], access: 'r' };
  const seen = { nativeId: '0x01', address: 'zigbee:01', name: 'Pad', kind: 'sensor', parent: null };
  const pad = { ...seen, reachable: true, capabilities: { press }, state: {} };
  zigbee.report([pad]);
  const { id: button } = await device('Pad');
  const lights = [
    { device: desk, set: { on: true, brightness: 80, color: '#00ff00' } },
    { device: shelf, set: { on: false } },
  ];
  const { id } = (await api('POST', '/scenes', { name: 'Pad 1', group: 'all', brightness: 100, lights }))
    .body;
  const at = (name, step) =>
    api('POST', '/automations', {
      name,
      when: { button, press: name },
      actions: [{ group: 'all', set: {}, ...step }],
    });
  assert.equal((await at('single_button_1', { scene: id })).status, 201);
  assert.equal((await at('long_button_1', { keep: id })).status, 201);
  // Either takes nothing else, and no scene that is not there; a plain command takes neither.
  assert.equal((await at('single_button_1', { scene: id, toggle: true })).status, 400);
  assert.equal((await at('long_button_1', { keep: id, scene: id })).status, 400);
  assert.equal((await at('long_button_1', { keep: 'gone' })).status, 404);
  assert.equal((await act({ group: 'all', set: {}, keep: id })).status, 400);
  const lamp = async () => (await device('Desk lamp')).state;
  const ran = async (name) => (await state()).automations.find((each) => each.name === name).lastRunAt;
  zigbee.report([{ ...pad, pressed: 'single_button_1' }]);
  await until(async () => (await lamp()).color === '#00ff00');
  await until(async () => (await device('Shelf')).state.on === false);
  // Set otherwise by hand, then held: the scene is the lights as they are now, and they are left so.
  await act({ device: desk, set: { color: '#ff0000', brightness: 30 } });
  await act({ device: shelf, set: { on: true } });
  zigbee.report([{ ...pad, pressed: 'long_button_1' }]);
  await until(() => ran('long_button_1'));
  const [kept] = (await state()).scenes;
  assert.deepEqual(kept.lights.find((each) => each.device === desk).set.color, '#ff0000');
  assert.equal(kept.lights.find((each) => each.device === shelf).set.on, true);
  assert.deepEqual([(await lamp()).color, (await lamp()).brightness], ['#ff0000', 30]);
  await act({ device: desk, set: { color: '#0000ff', brightness: 90 } });
  zigbee.report([{ ...pad, pressed: 'single_button_1' }]);
  await until(async () => (await lamp()).color === '#ff0000' && (await lamp()).brightness === 30);
  // A scene that is deleted takes along what showed it and what kept the lights in it.
  assert.equal((await api('DELETE', `/scenes/${id}`)).status, 204);
  assert.deepEqual((await state()).automations, []);
});
