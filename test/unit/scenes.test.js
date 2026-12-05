import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureStates, recallOrder } from '../../src/scenes.js';

const CAPS = {
  on: { type: 'boolean' },
  brightness: { type: 'number', min: 1, max: 100, unit: '%' },
  kelvin: { type: 'number', min: 2000, max: 6500, unit: 'K' },
  color: { type: 'color' },
  gradient: { type: 'list', of: { type: 'color' }, min: 2, max: 5 },
  gradientStyle: { type: 'enum', values: ['blend', 'mirror'] },
  effect: { type: 'enum', values: ['none', 'candle'] },
  speed: { type: 'number', min: 0, max: 100, unit: '%' },
  loop: { type: 'loop' },
};
const light = (id, state, extra = {}) => ({
  id,
  reachable: true,
  parent: null,
  capabilities: CAPS,
  state,
  ...extra,
});
const LOOP = { colors: ['#ff0000', '#0000ff'], periodMs: 60000, phase: 0.25 };

test('capture keeps on, brightness, speed and the first colour source that applies', () => {
  const base = {
    on: true,
    brightness: 40,
    speed: 10,
    kelvin: null,
    color: '#ff0000',
    gradient: null,
    effect: 'none',
    loop: null,
  };
  const states = captureStates(
    [
      light('a', { ...base, loop: LOOP, effect: 'candle' }),
      light('b', { ...base, effect: 'candle' }),
      light('c', { ...base, gradient: ['#ff0000', '#00ff00'], gradientStyle: 'mirror' }),
      light('d', { ...base, kelvin: 2700, color: '#ffb46b' }),
      light('e', base),
      light('f', { ...base, on: false }),
    ],
    () => [],
  );
  assert.deepEqual(states, {
    a: { on: true, brightness: 40, speed: 10, loop: LOOP },
    b: { on: true, brightness: 40, speed: 10, effect: 'candle' },
    c: { on: true, brightness: 40, speed: 10, gradient: ['#ff0000', '#00ff00'], gradientStyle: 'mirror' },
    d: { on: true, brightness: 40, speed: 10, kelvin: 2700 },
    e: { on: true, brightness: 40, speed: 10, color: '#ff0000' },
    f: { on: false },
  });
});

test('parts are kept only for a lamp that is on without an effect; an unreachable light keeps what it had', () => {
  const parts = { lit: [light('lit-ring', { on: true, color: '#00ff00' }, { parent: 'lit' })] };
  parts.off = [light('off-ring', { on: true, color: '#00ff00' }, { parent: 'off' })];
  parts.fx = [light('fx-ring', { on: true, color: '#00ff00' }, { parent: 'fx' })];
  const states = captureStates(
    [
      light('lit', { on: true, color: '#ff0000' }),
      light('off', { on: false }),
      light('fx', { on: true, effect: 'candle' }),
      light('away', { on: true, color: '#ffffff' }, { reachable: false }),
      light('gone', { on: true }, { reachable: false }),
    ],
    (id) => parts[id] ?? [],
    { away: { on: true, kelvin: 2700 } },
  );
  assert.deepEqual(Object.keys(states), ['lit', 'lit-ring', 'off', 'fx', 'away']);
  assert.deepEqual(states.away, { on: true, kelvin: 2700 });
});

test('recall goes lamps first, then the parts the scene switches off, then the rest; unknown ids are left out', () => {
  const devices = { lamp: {}, bulb: {}, ring: { parent: 'lamp' }, base: { parent: 'lamp' } };
  const order = recallOrder(
    { ring: { on: true }, lamp: { on: true }, base: { on: false }, gone: { on: true }, bulb: { on: true } },
    (id) => devices[id],
  ).map(([id]) => id);
  assert.deepEqual(order, ['lamp', 'bulb', 'base', 'ring']);
});
