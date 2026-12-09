import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costOf, describe, messageFor, readKeys, stateOf } from '../../src/drivers/zigbee/zigbee-map.js';
import { BULB, BUTTON } from '../support/fake-zigbee.js';

const { capabilities } = describe(BULB, {});

test('a colour bulb has power, brightness, white in its own range and colour, and nothing else it exposes', () => {
  const { kind, name, dropped } = describe(BULB, {});
  assert.deepEqual([kind, name], ['light', 'Colour bulb']);
  assert.deepEqual(capabilities, {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
    kelvin: { type: 'number', min: 2203, max: 7042, unit: 'K' },
    color: { type: 'color' },
  });
  assert.deepEqual(dropped, ['effect', 'power_on_behavior', 'color_temp_startup', 'color_hs']);
});

test('a white-only light has a read-only colour; a switch is a plug; a value it cannot report is assumed', () => {
  const state = { name: 'state', access: 7 };
  const light = describe({ exposes: [{ type: 'light', features: [state] }] }, {});
  assert.deepEqual(light.capabilities, { on: { type: 'boolean' }, color: { type: 'color', access: 'r' } });
  const plug = describe({ exposes: () => [{ type: 'switch', features: [{ ...state, access: 2 }] }] }, {});
  assert.equal(plug.kind, 'plug');
  assert.deepEqual(plug.capabilities, { on: { type: 'boolean', assumed: true } });
});

test('a button, and a model the converters do not know, can do nothing', () => {
  assert.deepEqual(describe(BUTTON, {}).capabilities, {});
  const unknown = describe(undefined, { modelID: 'MYSTERY' });
  assert.deepEqual([unknown.kind, unknown.name, unknown.capabilities], ['other', 'MYSTERY', {}]);
});

test('state: white is a kelvin and its swatch, colour empties kelvin, what is unknown is null', () => {
  assert.deepEqual(stateOf({}, capabilities), {});
  assert.deepEqual(stateOf({ state: 'ON' }, capabilities), {
    on: true,
    brightness: null,
    kelvin: null,
    color: null,
  });
  const white = { state: 'OFF', brightness: 127, color_mode: 'color_temp', color_temp: 370 };
  assert.deepEqual(stateOf({ ...white, color: { x: 0.7, y: 0.3 } }, capabilities), {
    on: false,
    brightness: 50,
    kelvin: 2703,
    color: '#fab577',
  });
  const red = { ...white, brightness: 0, color_mode: 'xy', color: { x: 0.7006, y: 0.2993 } };
  assert.deepEqual(stateOf(red, capabilities), { on: false, brightness: 1, kelvin: null, color: '#ff0000' });
});

test('a Change becomes the converters’ keys; a brightness alone leaves power as it is', () => {
  assert.deepEqual(messageFor({ on: true }), { state: 'ON' });
  assert.deepEqual(messageFor({ on: false, color: '#ff0000', transitionMs: 1500 }), {
    transition: 1.5,
    state: 'OFF',
  });
  assert.deepEqual(messageFor({ brightness: 1 }), { transition: 0.2, state: null, brightness: 3 });
  assert.deepEqual(messageFor({ on: true, brightness: 100, kelvin: 2700, transitionMs: 0 }), {
    state: 'ON',
    brightness: 254,
    color_temp: 370,
  });
  assert.deepEqual(Object.keys(messageFor({ color: '#00ff00' }).color), ['x', 'y']);
});

test('a Change costs one command, or two when both brightness and colour move', () => {
  assert.equal(costOf({ color: '#ff0000', transitionMs: 1000 }), 1);
  assert.equal(costOf({ on: true, brightness: 10 }), 1);
  assert.equal(costOf({ brightness: 10, kelvin: 3000 }), 2);
  assert.equal(costOf({}), 1, 'a read');
});

test('everything a device can report is read', () => {
  assert.deepEqual(readKeys(capabilities), ['state', 'brightness', 'color']);
  const white = { ...capabilities, color: { type: 'color', access: 'r' } };
  assert.deepEqual(readKeys(white), ['state', 'brightness', 'color_temp']);
});
