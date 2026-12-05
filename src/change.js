import { clamp, kelvinToHex } from './color.js';
import { ValidationError } from './errors.js';

/**
 * A Change: writable capability values plus an optional `transitionMs`. See docs/api.md.
 * @typedef {Record<string, unknown> & {transitionMs?: number}} Change
 */

/** The keys that decide what colour a light shows. A Change names at most one of them. */
export const COLOUR_SOURCES = ['color', 'kelvin', 'gradient', 'effect', 'loop'];
/** Keys that go with a colour source and are dropped with it when a newer source wins. */
const COLOUR_KEYS = [...COLOUR_SOURCES, 'gradientStyle'];
/** An hour: longer than any fade a person would ask for, short enough to catch a unit mistake. */
const MAX_TRANSITION_MS = 3_600_000;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
/** A loop's palette: two colours make a pulse; more than nine no longer reads as a palette. */
export const LOOP_COLORS = { min: 2, max: 9 };
/** Five seconds a turn is as fast as a bridge's budget can follow; an hour is a drift you barely see. */
export const LOOP_PERIOD_MS = { min: 5000, max: 3_600_000 };
const LOOP_KEYS = ['colors', 'periodMs', 'phase'];
const LOOP_DESCRIPTOR = { type: 'loop' };

/**
 * A device's capabilities as served: the server adds `loop` to every device that can show a colour
 * or a gradient, because the server runs loops, not the device.
 */
export function withLoop(capabilities) {
  if (!writable(capabilities.color) && !writable(capabilities.gradient)) return capabilities;
  return { ...capabilities, loop: LOOP_DESCRIPTOR };
}

/** Whether this key, with this value, sets a colour source ("effect": "none" and "loop": null end one instead). */
export function namesColourSource(key, value) {
  if (key === 'effect') return value !== 'none';
  if (key === 'loop') return value !== null;
  return COLOUR_SOURCES.includes(key);
}

const writable = (descriptor) => Boolean(descriptor) && descriptor.access !== 'r';

/**
 * Validates untrusted input against the capabilities of what it is aimed at, and returns a clean
 * Change. Every bad value is a ValidationError naming its field.
 * @param {unknown} input
 * @param {Record<string, object>} descriptors capabilities of the device, or the union of a group's
 * @param {string} [field] where the Change sits in the request, for error messages
 * @returns {Change}
 */
export function parseChange(input, descriptors, field = 'set') {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Expected a JSON object describing the change', { field });
  }
  const change = {};
  for (const [key, value] of Object.entries(input)) {
    const at = `${field}.${key}`;
    if (key === 'transitionMs') {
      change.transitionMs = wholeNumber(value, key, 0, MAX_TRANSITION_MS, '', at);
      continue;
    }
    const descriptor = Object.hasOwn(descriptors, key) ? descriptors[key] : undefined;
    if (!descriptor) throw new ValidationError(`"${key}" is not something this can change`, { field: at });
    if (!writable(descriptor)) throw new ValidationError(`"${key}" can only be read`, { field: at });
    change[key] = parseValue(value, key, descriptor, at);
  }
  if (!Object.keys(change).some((key) => key !== 'transitionMs')) {
    throw new ValidationError('Nothing to change: name at least one value to set', { field });
  }
  const sources = Object.entries(change).filter(([key, value]) => namesColourSource(key, value));
  if (sources.length > 1) {
    throw new ValidationError(
      `Set only one of ${sources.map(([key]) => `"${key}"`).join(' and ')}: a light shows one colour source at a time`,
      { field },
    );
  }
  return change;
}

function parseValue(value, key, descriptor, field) {
  switch (descriptor.type) {
    case 'boolean':
      if (typeof value !== 'boolean') throw new ValidationError(`"${key}" must be true or false`, { field });
      return value;
    case 'number':
      return wholeNumber(value, key, descriptor.min, descriptor.max, descriptor.unit, field);
    case 'enum':
      if (!descriptor.values.includes(value)) {
        throw new ValidationError(`"${key}" must be one of ${descriptor.values.join(', ')}`, { field });
      }
      return value;
    case 'color':
      return parseColor(value, key, field);
    case 'loop':
      return parseLoop(value, key, field);
    case 'list': {
      const { min = 0, max = Infinity } = descriptor;
      if (!Array.isArray(value) || value.length < min || value.length > max) {
        throw new ValidationError(`"${key}" must be a list of ${min} to ${max} colours`, { field });
      }
      return value.map((item, i) => parseColor(item, key, `${field}[${i}]`));
    }
    default:
      throw new ValidationError(`"${key}" cannot be set through the API yet`, { field });
  }
}

/** `null` ends a loop; otherwise `{colors, periodMs, phase?}`. */
function parseLoop(value, key, field) {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`"${key}" must be {"colors", "periodMs"} or null`, { field });
  }
  const extra = Object.keys(value).find((name) => !LOOP_KEYS.includes(name));
  if (extra) throw new ValidationError(`"${extra}" is not part of a loop`, { field: `${field}.${extra}` });
  const { colors } = value;
  if (!Array.isArray(colors) || colors.length < LOOP_COLORS.min || colors.length > LOOP_COLORS.max) {
    throw new ValidationError(`"colors" must be a list of ${LOOP_COLORS.min} to ${LOOP_COLORS.max} colours`, {
      field: `${field}.colors`,
    });
  }
  const loop = {
    colors: colors.map((item, i) => parseColor(item, 'colors', `${field}.colors[${i}]`)),
    periodMs: wholeNumber(
      value.periodMs,
      'periodMs',
      LOOP_PERIOD_MS.min,
      LOOP_PERIOD_MS.max,
      'ms',
      `${field}.periodMs`,
    ),
  };
  if (value.phase !== undefined) {
    if (typeof value.phase !== 'number' || !(value.phase >= 0 && value.phase <= 1)) {
      throw new ValidationError('"phase" must be a number from 0 to 1', { field: `${field}.phase` });
    }
    loop.phase = value.phase;
  }
  return loop;
}

function wholeNumber(value, key, min, max, unit, field) {
  if (!Number.isInteger(value) || value < min || value > max) {
    const shown = unit && unit !== '%' ? ` ${unit}` : '';
    throw new ValidationError(`"${key}" must be a whole number from ${min} to ${max}${shown}`, { field });
  }
  return value;
}

/**
 * A colour carries hue and saturation only: it is scaled so its largest channel is 255, which
 * is how a light shows it at any brightness. Black has no hue, so it is refused.
 */
function parseColor(value, key, field) {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    throw new ValidationError(`"${key}" must be a colour written #rrggbb`, { field });
  }
  const channels = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
  const max = Math.max(...channels);
  if (max === 0) throw new ValidationError(`"${key}" cannot be black: send "on": false instead`, { field });
  const hex = (c) =>
    Math.round((c * 255) / max)
      .toString(16)
      .padStart(2, '0');
  return `#${channels.map(hex).join('')}`;
}

/**
 * What a group can be told: every key at least one member can write. Numbers span the widest range,
 * enums every value, and each member later takes what it has (see fit).
 * @param {Array<Record<string, object>>} capabilityLists
 */
export function unionDescriptors(capabilityLists) {
  const union = {};
  for (const capabilities of capabilityLists) {
    for (const [key, descriptor] of Object.entries(capabilities)) {
      if (!writable(descriptor)) continue;
      const seen = union[key];
      if (!seen) union[key] = { ...descriptor };
      else if (descriptor.type === 'number' || descriptor.type === 'list') {
        seen.min = Math.min(seen.min, descriptor.min);
        seen.max = Math.max(seen.max, descriptor.max);
      } else if (descriptor.type === 'enum') {
        seen.values = [...new Set([...seen.values, ...descriptor.values])];
      }
    }
  }
  return union;
}

/**
 * The part of a valid Change one device can take: keys it lacks or cannot write are dropped,
 * numbers are clamped to its own range. `transitionMs` is kept for every device.
 * @returns {Change | null} null when nothing is left for it
 */
export function fit(change, capabilities) {
  const fitted = {};
  for (const [key, value] of Object.entries(change)) {
    if (key === 'transitionMs') {
      fitted[key] = value;
      continue;
    }
    const descriptor = capabilities[key];
    if (!writable(descriptor)) continue;
    if (descriptor.type === 'number') fitted[key] = clamp(value, descriptor.min, descriptor.max);
    else if (descriptor.type === 'enum' && !descriptor.values.includes(value)) continue;
    else fitted[key] = value;
  }
  return Object.keys(fitted).some((key) => key !== 'transitionMs') ? fitted : null;
}

/**
 * Two Changes for one light that meet before either is sent, as one. The newer keys win, and when
 * the newer one names a colour source the older one's colour keys go, so the result never holds two.
 */
export function mergeChange(older, newer) {
  const merged = { ...older };
  delete merged.transitionMs;
  if (Object.entries(newer).some(([key, value]) => namesColourSource(key, value))) {
    for (const key of COLOUR_KEYS) delete merged[key];
  }
  return { ...merged, ...newer };
}

/**
 * A device's state once a Change has been accepted: the keys sent replace the ones held, and a
 * colour source empties the others and moves the swatch in `color` to what was sent. Only keys
 * the state already has are emptied, so a light never gains a key it cannot have. `loop` is not
 * folded: it is whatever the animator is running.
 */
export function foldChange(state, change) {
  const folded = { ...state };
  for (const [key, value] of Object.entries(change)) {
    if (key !== 'transitionMs' && key !== 'loop') folded[key] = value;
  }
  const source = Object.keys(change).find((key) => key !== 'loop' && namesColourSource(key, change[key]));
  if (!source) return folded;
  const emptied = { kelvin: null, gradient: null, effect: 'none' };
  for (const [key, value] of Object.entries(emptied)) {
    if (key !== source && key in folded) folded[key] = value;
  }
  if ('color' in folded) {
    if (source === 'kelvin') folded.color = kelvinToHex(change.kelvin);
    if (source === 'gradient') folded.color = change.gradient[0];
  }
  return folded;
}
