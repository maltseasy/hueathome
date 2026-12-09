import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pacer } from '../../src/drivers/pacer.js';
import { FakeClock } from '../support/fake-clock.js';

/** A pacer whose sends are recorded as [time, key, change] and answered only when the test says so. */
function recordingPacer({ gapMs = 100, cost, lane } = {}) {
  const clock = new FakeClock(0);
  const sent = [];
  const answers = [];
  const pacer = new Pacer({
    gapMs,
    clock,
    cost,
    lane,
    send: (key, change) => {
      sent.push([clock.now(), key, change]);
      return new Promise((resolve, reject) => answers.push({ resolve, reject }));
    },
  });
  return { clock, sent, answers, pacer };
}

test('sends start a gap apart, in the order their keys joined, without waiting for answers', () => {
  const { clock, sent, pacer } = recordingPacer();
  pacer.enqueue('a', { on: true });
  pacer.enqueue('b', { on: true });
  pacer.enqueue('c', { on: false });
  assert.deepEqual(sent, [[0, 'a', { on: true }]], 'the first goes at once');
  clock.advance(100);
  clock.advance(100);
  assert.deepEqual(
    sent.map(([at, key]) => [at, key]),
    [
      [0, 'a'],
      [100, 'b'],
      [200, 'c'],
    ],
  );
});

test('a newer Change for a key that is still waiting is merged into it, and both callers get its answer', async () => {
  const { clock, sent, answers, pacer } = recordingPacer();
  pacer.enqueue('a', { on: true });
  const first = pacer.enqueue('b', { brightness: 10, color: '#ff0000' });
  const second = pacer.enqueue('b', { brightness: 20, kelvin: 3000, transitionMs: 0 });
  clock.advance(100);
  assert.deepEqual(sent[1], [100, 'b', { brightness: 20, kelvin: 3000, transitionMs: 0 }]);
  answers[1].resolve('done');
  assert.deepEqual(await Promise.all([first, second]), ['done', 'done']);
});

test('a Change for a key already sent waits for its own turn', () => {
  const { clock, sent, pacer } = recordingPacer();
  pacer.enqueue('a', { brightness: 10 });
  pacer.enqueue('a', { brightness: 20 });
  assert.equal(sent.length, 1);
  clock.advance(100);
  assert.deepEqual(sent[1], [100, 'a', { brightness: 20 }]);
});

test('a Change that costs several sends holds the pacer for that many gaps', () => {
  const { clock, sent, pacer } = recordingPacer({ cost: (key) => (key === 'a' ? 3 : 1) });
  pacer.enqueue('a', { on: true });
  pacer.enqueue('b', { on: true });
  clock.advance(299);
  assert.equal(sent.length, 1);
  clock.advance(1);
  assert.equal(sent.length, 2);
});

test('busy while something waits or the gap has not passed', () => {
  const { clock, pacer } = recordingPacer();
  assert.equal(pacer.busy, false);
  pacer.enqueue('a', { on: true });
  assert.equal(pacer.busy, true, 'the gap after a send');
  clock.advance(100);
  assert.equal(pacer.busy, false);
  pacer.enqueue('a', { on: true });
  pacer.enqueue('b', { on: true });
  clock.advance(50);
  assert.equal(pacer.busy, true);
});

test('a failed send fails its callers only, and clear fails what still waits', async () => {
  const { clock, answers, pacer } = recordingPacer();
  const a = pacer.enqueue('a', { on: true });
  const b = pacer.enqueue('b', { on: true });
  answers[0].reject(new Error('no answer'));
  await assert.rejects(a, /no answer/);
  pacer.clear(new Error('stopped'));
  await assert.rejects(b, /stopped/);
  assert.equal(clock.pending, 0);
});

test('keys of one lane are sent one at a time, merging meanwhile, and hold up nobody else', async () => {
  const { clock, sent, answers, pacer } = recordingPacer({ lane: (key) => key[0] });
  pacer.enqueue('a', { brightness: 10 }).catch(() => {});
  pacer.enqueue('a', { brightness: 20 });
  pacer.enqueue('a/read', {});
  pacer.enqueue('b', { on: true });
  clock.advance(100);
  pacer.enqueue('a', { brightness: 30 });
  clock.advance(1000);
  assert.deepEqual(
    sent.map(([at, key]) => [at, key]),
    [
      [0, 'a'],
      [100, 'b'],
    ],
  );
  answers[0].reject(new Error('no answer'));
  await new Promise(setImmediate);
  assert.deepEqual(sent[2], [1100, 'a', { brightness: 30 }], 'sent once the one before it has settled');
  answers[2].resolve();
  await new Promise(setImmediate);
  clock.advance(100);
  assert.deepEqual(sent[3].slice(0, 2), [1200, 'a/read']);
});
