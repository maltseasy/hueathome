import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandQueue, mergeChange } from '../../public/js/command-queue.js';
import { tick, until } from '../support/wait.js';

const lamp = { kind: 'device', id: 'desk' };
const room = { kind: 'group', id: 'bedroom' };

function makeQueue({ sendMs = 0, fail = false, gapMs = { device: 5, group: 20 } } = {}) {
  const log = { sent: [], errors: [], idle: 0 };
  const queue = new CommandQueue({
    send: async (target, change) => {
      log.sent.push({ target, change, at: Date.now() });
      await tick(sendMs);
      if (fail) throw new Error('send failed');
    },
    gapMs,
    onError: (err) => log.errors.push(err.message),
    onIdle: () => log.idle++,
  });
  return { queue, log };
}

test('a single change is sent immediately', async () => {
  const { queue, log } = makeQueue();
  queue.push(lamp, { on: true });
  assert.deepEqual(
    log.sent.map((s) => s.change),
    [{ on: true }],
  );
  await until(() => log.idle === 1);
});

test('changes made while a request is in flight are merged into one follow-up', async () => {
  const { queue, log } = makeQueue({ sendMs: 10 });
  queue.push(lamp, { brightness: 10 });
  queue.push(lamp, { brightness: 20 });
  queue.push(lamp, { on: true });
  queue.push(lamp, { brightness: 30 });
  await until(() => log.idle === 1);
  assert.deepEqual(
    log.sent.map((s) => s.change),
    [{ brightness: 10 }, { brightness: 30, on: true }],
  );
});

test('a newer colour source drops the older one, so only one is ever sent', () => {
  assert.deepEqual(mergeChange({ color: '#ff0000', brightness: 50 }, { kelvin: 3000 }), {
    brightness: 50,
    kelvin: 3000,
  });
  assert.deepEqual(mergeChange({ kelvin: 3000, gradientStyle: 'blend' }, { color: '#00ff00' }), {
    color: '#00ff00',
  });
  assert.deepEqual(mergeChange({ color: '#ff0000' }, { brightness: 10 }), {
    color: '#ff0000',
    brightness: 10,
  });
  assert.deepEqual(mergeChange({ color: '#ff0000' }, { effect: 'none' }), {
    color: '#ff0000',
    effect: 'none',
  });
  assert.deepEqual(mergeChange({ loop: { colors: [] } }, { effect: 'candle' }), { effect: 'candle' });
});

test("the older change's transition is dropped; the newer one's is kept", () => {
  assert.deepEqual(mergeChange({ brightness: 5, transitionMs: 2000 }, { brightness: 6 }), { brightness: 6 });
  assert.deepEqual(mergeChange({ brightness: 5 }, { on: true, transitionMs: 400 }), {
    brightness: 5,
    on: true,
    transitionMs: 400,
  });
});

test('different targets do not wait for each other', async () => {
  const { queue, log } = makeQueue({ sendMs: 20 });
  queue.push(lamp, { on: true });
  queue.push(room, { on: true });
  assert.equal(log.sent.length, 2);
});

test('rooms are paced more slowly than lights', async () => {
  const { queue, log } = makeQueue({ gapMs: { device: 5, group: 200 } });
  queue.push(room, { brightness: 1 });
  queue.push(room, { brightness: 2 });
  queue.push(lamp, { brightness: 1 });
  queue.push(lamp, { brightness: 2 });
  await until(() => log.sent.length === 4);
  const gap = (kind) => {
    const [a, b] = log.sent.filter((s) => s.target.kind === kind);
    return b.at - a.at;
  };
  assert.ok(gap('group') >= 195, `room gap was ${gap('group')}ms`);
  assert.ok(gap('device') < 195, `light gap was ${gap('device')}ms`);
});

test('a failed send is reported and does not block later changes', async () => {
  const { queue, log } = makeQueue({ fail: true });
  queue.push(lamp, { on: true });
  await until(() => log.idle === 1);
  queue.push(lamp, { on: false });
  await until(() => log.idle === 2);
  assert.deepEqual(log.errors, ['send failed', 'send failed']);
});
