import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromHueState, toHueState } from '../../src/drivers/hue/hue-state.js';

const HEX = /^#[0-9a-f]{6}$/;

test('toHueState: power only', () => {
  assert.deepEqual(toHueState({ on: false }), { transitiontime: 2, on: false });
  assert.deepEqual(toHueState({ on: true }), { transitiontime: 2, on: true });
});

test('toHueState: brightness is scaled to 1-254 and turns the light on', () => {
  assert.deepEqual(toHueState({ brightness: 100 }), { transitiontime: 2, on: true, bri: 254 });
  assert.deepEqual(toHueState({ brightness: 50 }), { transitiontime: 2, on: true, bri: 127 });
  assert.equal(toHueState({ brightness: 1 }).bri, 3);
  assert.equal(toHueState({ brightness: 0.1 }).bri, 1);
});

test('toHueState: brightness 0 turns the light off', () => {
  assert.deepEqual(toHueState({ brightness: 0 }), { transitiontime: 2, on: false });
});

test('toHueState: colour becomes hue and saturation', () => {
  assert.deepEqual(toHueState({ color: '#ff0000' }), { transitiontime: 2, on: true, hue: 0, sat: 254 });
  assert.deepEqual(toHueState({ color: '#00ff00' }), { transitiontime: 2, on: true, hue: 21845, sat: 254 });
  assert.equal(toHueState({ color: '#ffffff' }).sat, 0);
});

test('toHueState: kelvin becomes mireds, clamped to what bulbs support', () => {
  assert.equal(toHueState({ kelvin: 2700 }).ct, 370);
  assert.equal(toHueState({ kelvin: 10000 }).ct, 153);
  assert.equal(toHueState({ kelvin: 1000 }).ct, 500);
});

test('toHueState: an explicit "on" wins over the implied one', () => {
  assert.equal(toHueState({ brightness: 80, on: false }).on, false);
  assert.equal(toHueState({ brightness: 0, on: true }).on, true);
});

test('fromHueState: colour bulb in hue/sat mode', () => {
  const state = fromHueState({
    on: true,
    bri: 254,
    hue: 0,
    sat: 254,
    xy: [0.6, 0.3],
    ct: 300,
    colormode: 'hs',
  });
  assert.deepEqual(state, {
    on: true,
    capabilities: ['brightness', 'kelvin', 'color'],
    brightness: 100,
    kelvin: 3333,
    color: '#ff0000',
  });
});

test('fromHueState: colour bulb in xy mode uses xy', () => {
  const state = fromHueState({ on: true, bri: 200, hue: 1, sat: 1, xy: [0.153, 0.048], colormode: 'xy' });
  assert.match(state.color, HEX);
  assert.ok(parseInt(state.color.slice(5), 16) > parseInt(state.color.slice(1, 3), 16), 'expected blue-ish');
});

test('fromHueState: white-ambiance bulb has temperature but no colour control', () => {
  const state = fromHueState({ on: false, bri: 127, ct: 400, colormode: 'ct' });
  assert.deepEqual(state.capabilities, ['brightness', 'kelvin']);
  assert.equal(state.on, false);
  assert.equal(state.brightness, 50);
  assert.equal(state.kelvin, 2500);
  assert.match(state.color, HEX);
});

test('fromHueState: on/off plug has no extra controls and a default colour', () => {
  assert.deepEqual(fromHueState({ on: true }), { on: true, capabilities: [], color: '#ffd9a0' });
});

test('fromHueState: a dim light never reads as 0%', () => {
  assert.equal(fromHueState({ on: true, bri: 1 }).brightness, 1);
});

test('fromHueState: missing or zero temperature does not crash', () => {
  assert.equal(fromHueState({ on: true, bri: 10, ct: 0, colormode: 'ct' }).kelvin, null);
});

test('round trip: what we send is what we read back', () => {
  for (const brightness of [1, 25, 50, 75, 100]) {
    const sent = toHueState({ brightness });
    assert.equal(fromHueState({ on: sent.on, bri: sent.bri }).brightness, brightness);
  }
  // Colour comes back at full brightness (brightness is a separate control), within rounding.
  const sent = toHueState({ color: '#ff9a3c' });
  const back = fromHueState({ on: true, hue: sent.hue, sat: sent.sat, colormode: 'hs' }).color;
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  channels(back).forEach((value, i) => {
    assert.ok(Math.abs(value - channels('#ff9a3c')[i]) <= 2, `${back} should be close to #ff9a3c`);
  });
});
