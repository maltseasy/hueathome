import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeLights, fitsGroup, groupBody, groups, lightBody } from '../../src/drivers/hue/hue-map.js';
import { groupResources, lightResources, resourceId } from '../support/fake-hue-resources.js';

/** The resources of these lights (LightSpecs keyed by number), by id, as the cache holds them. */
function bridgeWith(lights, extra = []) {
  const resources = new Map();
  for (const [n, spec] of Object.entries(lights)) {
    const { light, device, connectivity } = lightResources(Number(n), spec);
    const shared = resources.get(device.id);
    if (shared) shared.services.splice(-1, 0, { rid: light.id, rtype: 'light' });
    else resources.set(device.id, device);
    resources.set(light.id, light);
    if (!resources.has(connectivity.id)) resources.set(connectivity.id, connectivity);
  }
  for (const resource of extra) resources.set(resource.id, resource);
  return resources;
}

const only = (lights) => describeLights(bridgeWith(lights))[0];

test('a colour light: brightness rounded, kelvin from the mirek range, colour from xy', () => {
  const light = only({
    1: { name: 'Desk', on: true, brightness: 49.6, mirek: null, xy: { x: 0.7006, y: 0.2993 } },
  });
  assert.deepEqual(light, {
    nativeId: resourceId('light', 1),
    address: 'zigbee:0017880100000001',
    name: 'Desk',
    kind: 'light',
    parent: null,
    reachable: true,
    fades: { color: true, gradient: false },
    capabilities: {
      on: { type: 'boolean' },
      brightness: { type: 'number', min: 1, max: 100, unit: '%' },
      kelvin: { type: 'number', min: 2000, max: 6535, unit: 'K' },
      color: { type: 'color' },
    },
    state: { on: true, brightness: 50, kelvin: null, color: '#ff0000' },
  });
});

test('in white mode the colour is the swatch of its kelvin; a dim light reads at least 1 %', () => {
  const { state } = only({ 1: { name: 'Desk', on: true, brightness: 0.2, mirek: 500 } });
  assert.deepEqual(state, { on: true, brightness: 1, kelvin: 2000, color: '#ffab5e' });
});

test('a dimmable white has a read-only colour of 2700 K; a light without dimming is a plug', () => {
  const white = only({ 1: { name: 'Hall', kind: 'white', on: false, brightness: 80 } });
  assert.deepEqual(white.capabilities.color, { type: 'color', access: 'r' });
  assert.equal(white.state.color, '#fab577');
  assert.equal('kelvin' in white.capabilities, false);
  const plug = only({ 1: { name: 'Fan', kind: 'plug', on: true } });
  assert.deepEqual(
    [plug.kind, plug.capabilities, plug.state],
    ['plug', { on: { type: 'boolean' } }, { on: true }],
  );
});

test('a gradient strip lists its points, its point count and its styles; an empty gradient is null', () => {
  const points = [
    { x: 0.7006, y: 0.2993 },
    { x: 0.1724, y: 0.7468 },
  ];
  const strip = only({
    1: { name: 'TV', mirek: null, gradient: { points, capable: 5, mode: 'interpolated_palette_mirrored' } },
  });
  assert.deepEqual(strip.capabilities.gradient, { type: 'list', of: { type: 'color' }, min: 2, max: 5 });
  assert.deepEqual(strip.capabilities.gradientStyle, {
    type: 'enum',
    values: ['blend', 'mirror', 'scatter'],
  });
  assert.deepEqual([strip.state.gradient, strip.state.gradientStyle], [['#ff0000', '#00ff00'], 'mirror']);
  const plain = only({ 1: { name: 'TV', gradient: { points: [] } } });
  assert.equal(plain.state.gradient, null);
});

test('effects come from effects_v2 or the older effects object, no_effect named none; one with neither has none', () => {
  for (const effectsShape of ['v2', 'v1', 'both']) {
    const lamp = only({ 1: { name: 'Lamp', effects: ['candle', 'fire'], effect: 'fire', effectsShape } });
    assert.deepEqual(
      lamp.capabilities.effect,
      { type: 'enum', values: ['none', 'candle', 'fire'] },
      effectsShape,
    );
    assert.equal(lamp.state.effect, 'fire', effectsShape);
  }
  assert.equal('effect' in only({ 1: { name: 'Play' } }).capabilities, false);
  assert.equal('effect' in only({ 1: { name: 'Bulb', effects: [] } }).capabilities, false);
});

test('reachable only while the Zigbee connection says connected', () => {
  assert.equal(only({ 1: { name: 'Lamp', reachable: false } }).reachable, false);
});

test('the hardware address is the same with the endpoint some firmware adds to it', () => {
  const resources = bridgeWith({ 1: { name: 'Desk', on: true } });
  const connectivity = [...resources.values()].find((each) => each.type === 'zigbee_connectivity');
  connectivity.mac_address = '00:11:22:33:44:55:66:77-0b';
  assert.equal(describeLights(resources)[0].address, 'zigbee:0011223344556677');
});

test('a fitting with two lights is two devices, told apart by /1 and /2 in their order on the fitting', () => {
  const lights = describeLights(
    bridgeWith({ 1: { name: 'Pendant' }, 2: { name: 'Pendant', sharesDeviceWith: 1 } }),
  );
  assert.deepEqual(
    lights.map((l) => [l.nativeId, l.address]),
    [
      [resourceId('light', 1), 'zigbee:0017880100000001/1'],
      [resourceId('light', 2), 'zigbee:0017880100000001/2'],
    ],
  );
});

test('a write carries only the keys in the Change, with 200 ms when no transition is asked for', () => {
  const light = lightResources(1, { name: 'Desk', effects: ['candle'] }).light;
  assert.deepEqual(lightBody({ on: false }, light), { dynamics: { duration: 200 }, on: { on: false } });
  assert.deepEqual(lightBody({ brightness: 40, kelvin: 7000, transitionMs: 0 }, light), {
    dynamics: { duration: 0 },
    dimming: { brightness: 40 },
    color_temperature: { mirek: 153 },
  });
  assert.deepEqual(lightBody({ effect: 'candle' }, light).effects_v2, { action: { effect: 'candle' } });
  assert.deepEqual(lightBody({ effect: 'none' }, light).effects_v2, { action: { effect: 'no_effect' } });
});

test('a colour sent while an effect runs ends the effect; the older effects object is used where v2 is missing', () => {
  const running = lightResources(1, { name: 'Desk', effects: ['candle'], effect: 'candle' }).light;
  assert.deepEqual(lightBody({ color: '#ff0000' }, running), {
    dynamics: { duration: 200 },
    color: { xy: { x: 0.7006, y: 0.2993 } },
    effects_v2: { action: { effect: 'no_effect' } },
  });
  const older = lightResources(1, {
    name: 'Desk',
    effects: ['candle'],
    effect: 'candle',
    effectsShape: 'v1',
  }).light;
  assert.deepEqual(lightBody({ kelvin: 2700 }, older).effects, { effect: 'no_effect' });
  const still = lightResources(1, { name: 'Desk', effects: ['candle'] }).light;
  assert.equal('effects_v2' in lightBody({ color: '#ff0000' }, still), false);
});

test('a gradient is sent as points from the plug end, with its style as the bridge names it', () => {
  const strip = lightResources(1, { name: 'TV', gradient: { points: [] } }).light;
  assert.deepEqual(
    lightBody({ gradient: ['#ff0000', '#00ff00'], gradientStyle: 'scatter' }, strip).gradient,
    {
      points: [{ color: { xy: { x: 0.7006, y: 0.2993 } } }, { color: { xy: { x: 0.1724, y: 0.7468 } } }],
      mode: 'random_pixelated',
    },
  );
});

test('a room command takes on, brightness, kelvin and colour only', () => {
  assert.equal(fitsGroup({ on: true, brightness: 20, kelvin: 3000, transitionMs: 0 }), true);
  assert.equal(fitsGroup({ color: '#ff0000' }), true);
  for (const key of ['gradient', 'gradientStyle', 'effect']) assert.equal(fitsGroup({ [key]: 'x' }), false);
  assert.deepEqual(groupBody({ color: '#00ff00', on: true }), {
    dynamics: { duration: 200 },
    on: { on: true },
    color: { xy: { x: 0.1724, y: 0.7468 } },
  });
});

test('rooms hold their devices and zones their lights; an empty room has no grouped_light', () => {
  const deviceOf = (n) => resourceId('device', n);
  const resources = bridgeWith({ 1: { name: 'A' }, 2: { name: 'B' } }, [
    ...groupResources('room', 1, { name: 'Den', lights: [1, 2] }, deviceOf),
    ...groupResources('room', 2, { name: 'Attic', lights: [] }, deviceOf),
    ...groupResources('zone', 1, { name: 'Reading', lights: [2] }, deviceOf),
  ]);
  assert.deepEqual(groups(resources), [
    {
      name: 'Den',
      type: 'room',
      nativeIds: [resourceId('light', 1), resourceId('light', 2)],
      groupedLight: resourceId('grouped_light', '10001'),
    },
    { name: 'Attic', type: 'room', nativeIds: [], groupedLight: null },
    {
      name: 'Reading',
      type: 'zone',
      nativeIds: [resourceId('light', 2)],
      groupedLight: resourceId('grouped_light', '20001'),
    },
  ]);
});
