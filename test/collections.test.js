import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hexToXy } from '../src/color.js';
import { startApp, stubDriver, until } from './fakes.js';

const puts = (bridge, id) => bridge.puts.filter((put) => put.id === id).map((put) => put.body);
const last = (bridge, id) => puts(bridge, id).at(-1);

test('a pad picks a scene collection, steps through its scenes and never switches what follows along', async (t) => {
  const zigbee = stubDriver();
  const { api, act, device, state, bridge } = await startApp(t, { extraDrivers: [zigbee] });
  const keys = ['single_button_1', 'double_button_1', 'double_button_2', 'long_button_1', 'triple_button_1'];
  const seen = { nativeId: '0x01', address: 'zigbee:01', name: 'Pad', kind: 'sensor', parent: null };
  const pad = { ...seen, reachable: true, state: {} };
  pad.capabilities = { press: { type: 'event', values: keys, access: 'r' } };
  zigbee.report([pad]);
  const [desk, ceiling, shelf, button] = await Promise.all(
    ['Desk lamp', 'Ceiling', 'Shelf', 'Pad'].map(async (name) => (await device(name)).id),
  );
  const room = async (name, deviceIds) => (await api('POST', '/groups', { name, deviceIds })).body.id;
  const office = await room('Office', [desk, ceiling]);
  const bath = await room('Bath', [shelf]);
  const lights = [{ device: desk, set: { on: true, brightness: 80, color: '#00ff00' } }];
  const green = (await api('POST', '/scenes', { name: 'Green', group: office, lights })).body.id;
  const scenes = [{ scene: green }, { name: 'Relax', set: { kelvin: 2200, brightness: 56 } }];
  const made = await api('POST', '/collections', { name: 'Office', groups: [office], along: [bath], scenes });
  assert.equal(made.status, 201);
  const { id } = made.body;
  const when = (press) => ({ button, press });
  const at = (press, step, trigger = when(press)) =>
    api('POST', '/automations', { name: press, when: trigger, actions: [{ set: {}, ...step }] });
  // Only a press can be for what its button picked, and a collection goes on, back or to a random scene.
  assert.equal((await at('x', { collection: 'picked', scene: 'next' }, { time: '07:00' })).status, 400);
  assert.equal((await at('double_button_2', { collection: id, scene: 'sideways' })).status, 400);
  assert.equal((await at('double_button_2', { collection: 'gone', scene: 'next' })).status, 404);
  assert.equal((await act({ collection: id, set: { on: true } })).status, 400);
  for (const [press, step] of [
    ['single_button_1', { collection: id }],
    ['double_button_1', { collection: 'picked', scene: 'previous' }],
    ['double_button_2', { collection: 'picked', scene: 'next' }],
    ['long_button_1', { collection: id, set: { on: true }, toggle: true }],
    ['triple_button_1', { collection: 'picked', keep: 'new' }],
  ])
    assert.equal((await at(press, step)).status, 201);
  const ran = async (name) => (await state()).automations.find((each) => each.name === name).lastRunAt;
  const press = async (name) => {
    const before = await ran(name);
    zigbee.report([{ ...pad, pressed: name }]);
    await until(async () => (await ran(name)) !== before);
  };
  // Nothing is picked yet: a step on changes nothing.
  const sent = bridge.puts.length;
  await press('double_button_2');
  assert.equal(bridge.puts.length, sent);
  // Picked: the lights that are on dip and come back, twice, the one that follows along too. None is switched.
  await press('single_button_1');
  assert.deepEqual((await state()).collections[0].pickedBy, [button]);
  const levels = (light) => puts(bridge, light).map((body) => body.dimming?.brightness);
  assert.deepEqual(levels('light-1'), [15, 50, 15, 50]);
  assert.deepEqual(levels('light-3'), [30, 100, 30, 100]);
  assert.deepEqual(puts(bridge, 'light-2'), []);
  assert.ok(bridge.puts.every((put) => put.body.on === undefined));
  // On: the saved scene, then the white, which the light that follows along takes as it is on.
  await press('double_button_2');
  assert.deepEqual(last(bridge, 'light-1').color.xy, hexToXy('#00ff00'));
  await press('double_button_2');
  assert.deepEqual(last(bridge, 'light-1').color_temperature, { mirek: 455 });
  assert.deepEqual(last(bridge, 'light-2').on, { on: true });
  assert.deepEqual(last(bridge, 'light-3').color_temperature, { mirek: 455 });
  assert.equal(last(bridge, 'light-3').on, undefined);
  // On from the last: the lights as they were before the first step.
  await press('double_button_2');
  assert.deepEqual(last(bridge, 'light-1').color.xy, hexToXy('#ff0000'));
  assert.deepEqual(last(bridge, 'light-1').dimming, { brightness: 50 });
  assert.deepEqual(last(bridge, 'light-2').on, { on: false });
  assert.deepEqual(last(bridge, 'light-3').color.xy, hexToXy('#0000ff'));
  // Back from there is off, for the lights it switches only; back again does nothing; on is as they were.
  await press('double_button_1');
  assert.equal((await device('Desk lamp')).state.on, false);
  assert.equal((await device('Shelf')).state.on, true);
  const off = bridge.puts.length;
  await press('double_button_1');
  assert.equal(bridge.puts.length, off);
  await press('double_button_2');
  assert.equal((await device('Desk lamp')).state.on, true);
  // A hand on one of its lights: the next step starts from the lights as they are now.
  await act({ device: desk, set: { color: '#ff00ff' } });
  await press('double_button_2');
  assert.deepEqual(last(bridge, 'light-1').color.xy, hexToXy('#00ff00'));
  await press('double_button_1');
  assert.deepEqual(last(bridge, 'light-1').color.xy, hexToXy('#ff00ff'));
  // Held: its lights off, and on again; what follows along stays as it is.
  await press('long_button_1');
  assert.equal((await device('Desk lamp')).state.on, false);
  assert.equal((await device('Shelf')).state.on, true);
  await press('long_button_1');
  assert.equal((await device('Ceiling')).state.on, true);
  // Its own on and off is a hand on its lights too: back to off, on again by the key, and back is off again.
  await press('double_button_1');
  assert.equal((await device('Desk lamp')).state.on, false);
  await press('long_button_1');
  await press('double_button_1');
  assert.equal((await device('Desk lamp')).state.on, false);
  assert.equal((await device('Shelf')).state.on, true);
  await press('long_button_1');
  // A white is a white only: one that would switch what follows along is refused.
  const switching = [{ name: 'On', set: { on: true, kelvin: 2700 } }];
  assert.equal((await api('PATCH', `/collections/${id}`, { scenes: switching })).status, 400);
  // Three times: the lights it switches as they are now are a new scene of its room, at its end.
  await press('triple_button_1');
  const { collections, scenes: saved } = await state();
  const kept = saved.find((each) => each.name === 'Office 3');
  assert.deepEqual(collections[0].scenes.at(-1), { scene: kept.id });
  assert.equal(kept.group, office);
  assert.deepEqual(kept.lights.map((each) => each.device).toSorted(), [desk, ceiling].toSorted());
  // A scene that is deleted leaves it; its last room takes it along, and what its presses ran with it.
  assert.equal((await api('DELETE', `/scenes/${green}`)).status, 204);
  assert.equal((await state()).collections[0].scenes.length, 2);
  assert.equal((await api('DELETE', `/groups/${office}`)).status, 204);
  assert.deepEqual((await state()).collections, []);
  const left = (await state()).automations.map((each) => each.name);
  assert.deepEqual(left.toSorted(), ['double_button_1', 'double_button_2', 'triple_button_1']);
});
