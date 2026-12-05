import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fadeFrame, keepPlace, loopFrame, nextFrame, planFade, ring } from '../../src/animate.js';
import { mix } from '../../src/color.js';

const RGB = ['#ff0000', '#00ff00', '#0000ff'];
const LOOP = { type: 'loop', colors: RGB, periodMs: 60_000, phase: 0 };
const FADES = { color: true, gradient: false };

test('mix goes through linear light and keeps the largest channel at 255', () => {
  assert.equal(mix('#ff0000', '#00ff00', 0), '#ff0000');
  assert.equal(mix('#ff0000', '#00ff00', 1), '#00ff00');
  assert.equal(mix('#ff0000', '#00ff00', 0.5), '#ffff00', 'red and green make yellow, not brown');
  assert.equal(mix('#ff0000', '#0000ff', 0.5), '#ff00ff');
});

test('the ring closes: a full turn is the first colour again, and each colour sits 1/n round', () => {
  assert.equal(ring(RGB, 0), '#ff0000');
  assert.equal(ring(RGB, 1 / 3), '#00ff00');
  assert.equal(ring(RGB, 2 / 3), '#0000ff');
  assert.equal(ring(RGB, 1), '#ff0000');
  assert.equal(ring(RGB, 5 / 6), '#ff00ff', 'blue back to red passes magenta');
  assert.equal(ring(RGB, -1 / 3), '#0000ff', 'negative turns wrap too');
});

test('a loop frame follows the clock and the phase; a gradient carries the whole palette along it', () => {
  assert.deepEqual(loopFrame(LOOP, 0), { color: '#ff0000' });
  assert.deepEqual(loopFrame(LOOP, 20_000), { color: '#00ff00' });
  assert.deepEqual(loopFrame({ ...LOOP, phase: 1 / 3 }, 0), { color: '#00ff00' });
  assert.deepEqual(loopFrame(LOOP, 0, 3), { gradient: RGB });
  assert.deepEqual(loopFrame(LOOP, 20_000, 3), { gradient: ['#00ff00', '#0000ff', '#ff0000'] });
});

test('a changed speed keeps the loop where it is at that moment', () => {
  const t = 1_234_567;
  const faster = { ...LOOP, periodMs: 10_000, phase: keepPlace(LOOP, 10_000, t) };
  assert.equal(loopFrame(faster, t).color, loopFrame(LOOP, t).color);
  assert.ok(faster.phase >= 0 && faster.phase < 1);
});

test('a fade is a straight line that ends exactly on its target', () => {
  const fade = {
    from: { brightness: 10, color: '#ff0000' },
    to: { brightness: 90, color: '#00ff00' },
    startAt: 0,
    endAt: 1000,
  };
  assert.deepEqual(fadeFrame(fade, 0), { brightness: 10, color: '#ff0000' });
  assert.deepEqual(fadeFrame(fade, 500), { brightness: 50, color: '#ffff00' });
  assert.deepEqual(fadeFrame(fade, 1000), fade.to);
  assert.deepEqual(fadeFrame(fade, 5000), fade.to);
});

test('a long fade fades what can fade and sends the rest at once; fading out goes to the lowest brightness', () => {
  const light = {
    capabilities: { brightness: { type: 'number', min: 1, max: 100 } },
    state: { on: true, brightness: 80, effect: 'candle' },
  };
  assert.deepEqual(planFade(light, { brightness: 20, effect: 'none', transitionMs: 60_000 }, 0), {
    fade: { type: 'fade', from: { brightness: 80 }, to: { brightness: 20 }, startAt: 0, endAt: 60_000 },
    atOnce: { effect: 'none' },
  });
  assert.deepEqual(planFade(light, { on: false, transitionMs: 60_000 }, 0).fade, {
    type: 'fade',
    from: { brightness: 80 },
    to: { brightness: 1 },
    off: true,
    startAt: 0,
    endAt: 60_000,
  });
  const off = { ...light, state: { on: false, brightness: 80 } };
  assert.deepEqual(planFade(off, { on: false, transitionMs: 60_000 }, 0), {
    fade: null,
    atOnce: { on: false },
  });
  assert.deepEqual(
    planFade(off, { on: true, brightness: 60, transitionMs: 60_000 }, 0).fade.from,
    { brightness: 1 },
    'a light coming on rises from the dark',
  );
});

test('frames are spaced by the budget, and a lamp that fades is sent where it should be one step on', () => {
  const ahead = nextFrame(LOOP, { now: 0, spread: 0, points: 0, fades: FADES });
  assert.deepEqual(ahead, { change: { color: loopFrame(LOOP, 3000).color, transitionMs: 3000 }, step: 3000 });
  const crowded = nextFrame(LOOP, { now: 0, spread: 6000, points: 0, fades: FADES });
  assert.equal(crowded.step, 6000, 'thirty Hue lights: each every 6 s');
  const jumping = nextFrame(LOOP, { now: 0, spread: 0, points: 3, fades: FADES });
  assert.deepEqual(
    jumping,
    { change: { gradient: RGB }, step: 1000 },
    'a gradient the lamp cannot fade: now, once a second',
  );
  const fade = { type: 'fade', from: { brightness: 0 }, to: { brightness: 100 }, startAt: 0, endAt: 25_000 };
  assert.deepEqual(nextFrame(fade, { now: 20_000, spread: 0, points: 0, fades: FADES }), {
    change: { brightness: 100, transitionMs: 5000 },
    step: 5000,
  });
});
