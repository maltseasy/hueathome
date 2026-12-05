// Pure: the frames of a loop or a fade at a moment, worked out from the clock alone, so a light
// lands in the same place whenever it is asked (after a pause, after a restart).

import { clamp, mix } from './color.js';

const frac = (x) => x - Math.floor(x);

/** Up to this, a lamp runs a transition itself; a longer one is stepped by the server as a fade. */
export const MAX_NATIVE_FADE_MS = 10_000;
/** Shortest and longest step of a loop the lamp fades: a twentieth of a turn, within these. */
const LOOP_STEP_MS = { min: 1000, max: 10_000, share: 1 / 20 };
/** A frame the lamp cannot fade is still sent no more than once a second per light. */
const JUMP_STEP_MS = 1000;
/** Keys a fade moves gradually; any other key in its Change is sent with the first frame. */
const FADING = ['brightness', 'kelvin', 'color', 'gradient', 'speed'];
const writable = (descriptor) => Boolean(descriptor) && descriptor.access !== 'r';

/**
 * The colour at `turns` around a closed ring of colours: 0 is the first, 1/n the second, and 1
 * the first again. Neighbours are mixed in linear light.
 * @param {string[]} colors
 * @param {number} turns
 */
export function ring(colors, turns) {
  const at = frac(turns) * colors.length;
  const i = Math.floor(at) % colors.length;
  return mix(colors[i], colors[(i + 1) % colors.length], at - Math.floor(at));
}

/**
 * A loop's frame at time `t`: a colour, or for a light with a gradient of `k` points the whole
 * palette along it, travelling.
 * @param {{colors: string[], periodMs: number, phase: number}} loop
 * @param {number} t clock time in ms
 * @param {number} [points] gradient points the light has; 0 for a light with one colour
 * @returns {{color: string} | {gradient: string[]}}
 */
export function loopFrame({ colors, periodMs, phase }, t, points = 0) {
  const turns = t / periodMs + phase;
  if (points < 2) return { color: ring(colors, turns) };
  return { gradient: Array.from({ length: points }, (_, j) => ring(colors, turns + j / points)) };
}

/**
 * Where a loop with a new period must start so that, at time `t`, it is where the old one is:
 * a one-step move of the speed slider must not jump every light by hundreds of turns.
 */
export function keepPlace(old, periodMs, t) {
  return frac(t / old.periodMs + old.phase - t / periodMs);
}

/**
 * A fade's frame at time `t`: numbers and colours on the straight line from `from` to `to`; at or
 * after `endAt` exactly `to`.
 * @param {{from: object, to: object, startAt: number, endAt: number}} fade
 */
export function fadeFrame({ from, to, startAt, endAt }, t) {
  const share = endAt > startAt ? clamp((t - startAt) / (endAt - startAt), 0, 1) : 1;
  if (share === 1) return { ...to };
  const frame = {};
  for (const [key, end] of Object.entries(to)) {
    const start = from[key];
    if (typeof end === 'number') frame[key] = Math.round(start + (end - start) * share);
    else if (typeof end === 'string') frame[key] = mix(start, end, share);
    else frame[key] = end.map((color, i) => mix(start[i], color, share));
  }
  return frame;
}

/** Whether a value can be faded from `start` to `end`, rather than set at once. */
export function fadeable(start, end) {
  if (typeof end === 'number') return typeof start === 'number';
  if (typeof end === 'string') return typeof start === 'string' && start.startsWith('#');
  return Array.isArray(end) && Array.isArray(start) && start.length === end.length;
}

/**
 * Splits a Change with a long `transitionMs` into a fade and what is sent at once. A light that is
 * coming on rises from its lowest brightness; `{"on": false}` fades to the lowest, then switches
 * off. A light that is off, or that cannot dim, is simply switched off.
 * @returns {{fade: object | null, atOnce: object}}
 */
export function planFade(device, change, now) {
  const { transitionMs, ...rest } = change;
  const endAt = now + transitionMs;
  const lit = device.state.on === true;
  const lowest = device.capabilities.brightness?.min ?? 1;
  if (rest.on === false) {
    if (!lit || !writable(device.capabilities.brightness)) return { fade: null, atOnce: rest };
    const from = { brightness: device.state.brightness };
    const fade = { type: 'fade', from, to: { brightness: lowest }, off: true, startAt: now, endAt };
    return { fade, atOnce: {} };
  }
  const from = {};
  const to = {};
  const atOnce = {};
  for (const [key, value] of Object.entries(rest)) {
    const start = key === 'brightness' && !lit ? lowest : device.state[key];
    if (FADING.includes(key) && fadeable(start, value) && JSON.stringify(start) !== JSON.stringify(value)) {
      from[key] = start;
      to[key] = value;
    } else atOnce[key] = value;
  }
  if (Object.keys(to).length === 0) return { fade: null, atOnce };
  return { fade: { type: 'fade', from, to, startAt: now, endAt }, atOnce };
}

/**
 * The frame to send now and the time to the next one. The step is never shorter than `spread`,
 * which keeps the driver within its budget. A lamp that fades by itself is sent where it should be
 * one step from now, over that step, so it glides and a lost command heals at the next turn.
 * @param {object} activity a loop or a fade
 * @param {object} at
 * @param {number} at.now
 * @param {number} at.spread ms between this light's turns that the budget allows
 * @param {number} at.points the light's gradient points (0 without a gradient)
 * @param {{color: boolean, gradient: boolean}} at.fades
 */
export function nextFrame(activity, { now, spread, points, fades }) {
  let change;
  let step;
  let ahead;
  if (activity.type === 'loop') {
    ahead = points ? fades.gradient : fades.color;
    const native = clamp(activity.periodMs * LOOP_STEP_MS.share, LOOP_STEP_MS.min, LOOP_STEP_MS.max);
    step = Math.max(spread, ahead ? native : JUMP_STEP_MS);
    change = loopFrame(activity, ahead ? now + step : now, points);
  } else {
    ahead = 'gradient' in activity.to ? fades.gradient : fades.color;
    const wanted = Math.max(spread, ahead ? MAX_NATIVE_FADE_MS : JUMP_STEP_MS);
    step = Math.min(wanted, Math.max(0, activity.endAt - now));
    change = fadeFrame(activity, ahead ? now + step : now);
  }
  if (ahead && step > 0) change.transitionMs = step;
  return { change, step };
}
