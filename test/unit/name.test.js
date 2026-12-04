import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ValidationError } from '../../src/errors.js';
import { MAX_NAME_LENGTH, parseName } from '../../src/name.js';

test('accepts a name and tidies its spaces', () => {
  assert.equal(parseName({ name: 'Desk lamp' }), 'Desk lamp');
  assert.equal(parseName({ name: '  Desk \t lamp\n' }), 'Desk lamp');
});

test('accepts a name of exactly the longest length', () => {
  const name = 'x'.repeat(MAX_NAME_LENGTH);
  assert.equal(parseName({ name }), name);
});

test('rejects missing, empty, non-text and over-long names', () => {
  for (const input of [
    null,
    undefined,
    'Desk',
    {},
    { name: '' },
    { name: '  ' },
    { name: 7 },
    { name: ['a'] },
  ]) {
    assert.throws(() => parseName(input), ValidationError, JSON.stringify(input));
  }
  assert.throws(() => parseName({ name: 'x'.repeat(MAX_NAME_LENGTH + 1) }), /32 characters or fewer/);
});

test('rejects a name containing control characters', () => {
  for (const name of ['\u001b[31mred', 'a\u0000b', '\u0007bell', 'x\u007fy', 'x\u009b31my']) {
    assert.throws(() => parseName({ name }), ValidationError, JSON.stringify(name));
    assert.throws(() => parseName({ name }), /must not contain control characters/, JSON.stringify(name));
  }
});

test('keeps accents and joined emoji as they are', () => {
  assert.equal(parseName({ name: 'Café 👨‍👩‍👧' }), 'Café 👨‍👩‍👧');
});
