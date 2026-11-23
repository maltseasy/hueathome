import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChange } from '../../src/change.js';
import { ValidationError } from '../../src/errors.js';

test('accepts each supported field and passes values through', () => {
  assert.deepEqual(parseChange({ on: true }), { on: true });
  assert.deepEqual(parseChange({ brightness: 0 }), { brightness: 0 });
  assert.deepEqual(parseChange({ brightness: 100 }), { brightness: 100 });
  assert.deepEqual(parseChange({ kelvin: 2700 }), { kelvin: 2700 });
  assert.deepEqual(parseChange({ on: false, brightness: 40, color: '#12ab34', kelvin: 4000 }), {
    on: false,
    brightness: 40,
    color: '#12ab34',
    kelvin: 4000,
  });
});

test('normalizes colour to lower case', () => {
  assert.deepEqual(parseChange({ color: '#FFAA00' }), { color: '#ffaa00' });
});

test('drops fields it does not know about', () => {
  assert.deepEqual(parseChange({ on: true, transitiontime: 9999, __proto__: { x: 1 } }), { on: true });
});

test('rejects bodies that are not objects', () => {
  for (const input of [null, undefined, 'on', 5, [], [{ on: true }]]) {
    assert.throws(() => parseChange(input), ValidationError, JSON.stringify(input));
  }
});

test('rejects an empty change', () => {
  assert.throws(() => parseChange({}), /Nothing to change/);
  assert.throws(() => parseChange({ unknown: 1 }), /Nothing to change/);
});

test('rejects wrong types and out-of-range values, naming the field', () => {
  const bad = [
    [{ on: 'yes' }, /"on"/],
    [{ on: 1 }, /"on"/],
    [{ brightness: '50' }, /"brightness"/],
    [{ brightness: -1 }, /"brightness"/],
    [{ brightness: 101 }, /"brightness"/],
    [{ brightness: NaN }, /"brightness"/],
    [{ kelvin: 500 }, /"kelvin"/],
    [{ kelvin: Infinity }, /"kelvin"/],
    [{ color: 'red' }, /"color"/],
    [{ color: '#fff' }, /"color"/],
    [{ color: '#gggggg' }, /"color"/],
    [{ color: 123456 }, /"color"/],
  ];
  for (const [input, pattern] of bad) {
    assert.throws(() => parseChange(input), pattern, JSON.stringify(input));
    assert.throws(() => parseChange(input), ValidationError);
  }
});
