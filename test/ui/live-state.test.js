import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChange } from '../../public/js/live-state.js';

const snapshot = () => ({
  home: { version: '1' },
  devices: [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ],
});

test('a change replaces the document with that id', () => {
  const state = snapshot();
  applyChange(state, { type: 'devices', id: 'b', value: { id: 'b', name: 'Bee' } });
  assert.deepEqual(state.devices, [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'Bee' },
  ]);
});

test('a change for an unknown id adds it; value null removes it', () => {
  const state = snapshot();
  applyChange(state, { type: 'devices', id: 'c', value: { id: 'c', name: 'C' } });
  applyChange(state, { type: 'devices', id: 'a', value: null });
  applyChange(state, { type: 'devices', id: 'zzz', value: null });
  assert.deepEqual(
    state.devices.map((d) => d.id),
    ['b', 'c'],
  );
});

test('a change to a document without ids (home) replaces it whole', () => {
  const state = snapshot();
  applyChange(state, { type: 'home', value: { version: '2' } });
  assert.deepEqual(state.home, { version: '2' });
});
