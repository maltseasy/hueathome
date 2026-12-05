import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addresses, describeLight, toHueState } from '../../src/drivers/hue/hue-state.js';

const HEX = /^#[0-9a-f]{6}$/;
const colourBulb = (state) => ({
  state: { on: true, bri: 254, hue: 0, sat: 254, xy: [0.6, 0.3], ct: 300, ...state },
});

test('toHueState: power only', () => {
  assert.deepEqual(toHueState({ on: false }), { transitiontime: 2, on: false });
  assert.deepEqual(toHueState({ on: true }), { transitiontime: 2, on: true });
});

test('toHueState: brightness is scaled to 1-254 and does not switch the light on by itself', () => {
  assert.deepEqual(toHueState({ brightness: 100 }), { transitiontime: 2, bri: 254 });
  assert.deepEqual(toHueState({ brightness: 50 }), { transitiontime: 2, bri: 127 });
  assert.equal(toHueState({ brightness: 1 }).bri, 3);
});

test('toHueState: colour becomes hue and saturation', () => {
  assert.deepEqual(toHueState({ color: '#ff0000' }), { transitiontime: 2, hue: 0, sat: 254 });
  assert.deepEqual(toHueState({ color: '#00ff00', on: true }), {
    transitiontime: 2,
    on: true,
    hue: 21845,
    sat: 254,
  });
  assert.equal(toHueState({ color: '#ffffff' }).sat, 0);
});

test('toHueState: kelvin becomes mireds, clamped to what bulbs support', () => {
  assert.equal(toHueState({ kelvin: 2700 }).ct, 370);
  assert.equal(toHueState({ kelvin: 10000 }).ct, 153);
  assert.equal(toHueState({ kelvin: 1000 }).ct, 500);
});

test('toHueState: a transition is given to the bridge in tenths of a second', () => {
  assert.equal(toHueState({ on: true, transitionMs: 0 }).transitiontime, 0);
  assert.equal(toHueState({ on: true, transitionMs: 2000 }).transitiontime, 20);
  assert.equal(toHueState({ on: true, transitionMs: 1250 }).transitiontime, 13);
});

test('describeLight: a colour bulb in hue/sat mode can set every value, and shows no temperature', () => {
  assert.deepEqual(describeLight(colourBulb({ colormode: 'hs' })), {
    kind: 'light',
    capabilities: {
      on: { type: 'boolean' },
      brightness: { type: 'number', min: 1, max: 100, unit: '%' },
      kelvin: { type: 'number', min: 2000, max: 6535, unit: 'K' },
      color: { type: 'color' },
    },
    state: { on: true, brightness: 100, kelvin: null, color: '#ff0000' },
  });
});

test('describeLight: a colour bulb in xy mode takes its swatch from xy', () => {
  const { color } = describeLight(colourBulb({ xy: [0.153, 0.048], colormode: 'xy' })).state;
  assert.match(color, HEX);
  assert.ok(parseInt(color.slice(5), 16) > parseInt(color.slice(1, 3), 16), 'expected blue-ish');
});

test('describeLight: a colour bulb showing white reports its temperature, and a swatch of it', () => {
  const { state } = describeLight(colourBulb({ colormode: 'ct', ct: 370 }));
  assert.equal(state.kelvin, 2703);
  assert.match(state.color, HEX);
});

test('describeLight: a white ambiance bulb has temperature, and a colour it can only read', () => {
  const { kind, capabilities, state } = describeLight({
    state: { on: false, bri: 127, ct: 400, colormode: 'ct' },
  });
  assert.equal(kind, 'light');
  assert.deepEqual(capabilities.color, { type: 'color', access: 'r' });
  assert.deepEqual([state.on, state.brightness, state.kelvin], [false, 50, 2500]);
});

test('describeLight: the temperature range comes from what the light says about itself', () => {
  const light = {
    state: { on: true, bri: 1, ct: 454, colormode: 'ct' },
    capabilities: { control: { ct: { min: 153, max: 454 } } },
  };
  assert.deepEqual(describeLight(light).capabilities.kelvin, {
    type: 'number',
    min: 2203,
    max: 6535,
    unit: 'K',
  });
});

test('describeLight: a dimmable white with a fixed temperature shows a warm white swatch', () => {
  const { capabilities, state } = describeLight({ state: { on: true, bri: 254 } });
  assert.equal(capabilities.kelvin, undefined);
  assert.match(state.color, HEX);
});

test('describeLight: an on/off plug can only be switched', () => {
  for (const light of [
    { state: { on: true } },
    { type: 'On/Off plug-in unit', state: { on: true, bri: 254 } },
  ]) {
    const { kind, capabilities, state } = describeLight(light);
    assert.equal(kind, 'plug');
    assert.deepEqual(capabilities, { on: { type: 'boolean' } });
    assert.deepEqual(state, { on: true });
  }
});

test('describeLight: a dim light never reads as 0%, and a missing temperature does not crash', () => {
  assert.equal(describeLight({ state: { on: true, bri: 1 } }).state.brightness, 1);
  assert.equal(describeLight({ state: { on: true, bri: 10, ct: 0, colormode: 'ct' } }).state.kelvin, null);
});

test('round trip: what is sent is what is read back', () => {
  for (const brightness of [1, 25, 50, 75, 100]) {
    const sent = toHueState({ brightness });
    assert.equal(describeLight({ state: { on: true, bri: sent.bri } }).state.brightness, brightness);
  }
  // Colour comes back at full brightness (brightness is a separate control), within rounding.
  const sent = toHueState({ color: '#ff9a3c' });
  const back = describeLight({ state: { on: true, bri: 1, hue: sent.hue, sat: sent.sat, colormode: 'hs' } })
    .state.color;
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  channels(back).forEach((value, i) => {
    assert.ok(Math.abs(value - channels('#ff9a3c')[i]) <= 2, `${back} should be close to #ff9a3c`);
  });
});

test('addresses: the first eight bytes of uniqueid, with /n where lights share them', () => {
  const found = addresses({
    1: { uniqueid: '00:17:88:01:00:bd:c7:b9-0b' },
    10: { uniqueid: '00:17:88:01:02:aa:bb:cc-0c' },
    2: { uniqueid: '00:17:88:01:02:AA:BB:CC-0b' },
    3: {},
    4: { uniqueid: 'not-a-zigbee-address' },
  });
  assert.deepEqual(Object.fromEntries(found), {
    1: 'zigbee:0017880100bdc7b9',
    2: 'zigbee:0017880102aabbcc/1',
    3: null,
    4: null,
    10: 'zigbee:0017880102aabbcc/2',
  });
});
