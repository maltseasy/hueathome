import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandQueue } from '../../public/js/command-queue.js';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const lamp = { kind: 'devices', driver: 'hue', id: '1' };
const room = { kind: 'groups', driver: 'hue', id: '10' };

function makeQueue({ sendMs = 0, fail = false, gapMs = { devices: 5, groups: 20 } } = {}) {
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
  await tick(20);
  assert.equal(log.idle, 1);
});

test('changes made while a request is in flight are merged into one follow-up', async () => {
  const { queue, log } = makeQueue({ sendMs: 10 });
  queue.push(lamp, { brightness: 10 });
  queue.push(lamp, { brightness: 20 });
  queue.push(lamp, { on: true });
  queue.push(lamp, { brightness: 30 });
  await tick(60);
  assert.deepEqual(
    log.sent.map((s) => s.change),
    [{ brightness: 10 }, { brightness: 30, on: true }],
  );
  assert.equal(log.idle, 1);
});

test('different targets do not wait for each other', async () => {
  const { queue, log } = makeQueue({ sendMs: 20 });
  queue.push(lamp, { on: true });
  queue.push(room, { on: true });
  assert.equal(log.sent.length, 2);
});

test('rooms are paced more slowly than lights', async () => {
  const { queue, log } = makeQueue({ gapMs: { devices: 5, groups: 40 } });
  queue.push(room, { brightness: 1 });
  queue.push(room, { brightness: 2 });
  queue.push(lamp, { brightness: 1 });
  queue.push(lamp, { brightness: 2 });
  await tick(80);
  const gap = (kind) => {
    const [a, b] = log.sent.filter((s) => s.target.kind === kind);
    return b.at - a.at;
  };
  assert.ok(gap('groups') >= 35, `room gap was ${gap('groups')}ms`);
  assert.ok(gap('devices') < 35, `light gap was ${gap('devices')}ms`);
});

test('a failed send is reported and does not block later changes', async () => {
  const { queue, log } = makeQueue({ fail: true });
  queue.push(lamp, { on: true });
  await tick(20);
  queue.push(lamp, { on: false });
  await tick(20);
  assert.deepEqual(log.errors, ['send failed', 'send failed']);
  assert.equal(log.sent.length, 2);
  assert.equal(log.idle, 2);
});
