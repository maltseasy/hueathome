// Pure: what a Govee lamp is made of, by model, and how its remembered state is served. The lamp says
// nothing about itself beyond its model, so this table is the only source of its capabilities.

import { kelvinToHex } from '../../color.js';

/** The lamp blacks out on whites outside this range, so every path clamps to it. */
export const KELVIN = { min: 2700, max: 6500 };

/**
 * Which physical ring segment each gradient position lights, from the first colour of a gradient
 * to the last. Watched on the lamp: segment 1 faces away from the wall, into the room, and the
 * numbers run clockwise seen from above, so a gradient goes round the ring in its natural order.
 */
export const RING_SEGMENT_ORDER = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * The H60B0's built-in scenes that need no upload, by the name served as an `effect`. Only
 * rainbow (3) and moonlight (21) have been seen on the lamp; the others keep a numbered name
 * ("Scene 1" on the page) until they are watched and named.
 */
export const SCENES = {
  scene_1: 1,
  scene_2: 2,
  rainbow: 3,
  scene_4: 4,
  scene_5: 5,
  scene_6: 6,
  scene_7: 7,
  scene_8: 8,
  scene_9: 9,
  scene_10: 10,
  scene_17: 17,
  scene_18: 18,
  scene_19: 19,
  scene_20: 20,
  moonlight: 21,
  scene_22: 22,
  scene_99: 99,
};

/**
 * The lamp lights two of its three parts at most. Switching the third on drops one: the part named
 * here for the part being lit, else the one lit longest. Watched on the lamp: with the ring lit, the
 * ripple and the lower light push each other out, and the ring stays.
 */
export const DROPPED_WHEN_LIT = { lower: 'ripple', ripple: 'lower' };

/** A lamp's parts, in the order they are listed. */
export const PART_NAMES = ['ripple', 'ring', 'lower'];
export const RING_SEGMENTS = RING_SEGMENT_ORDER.length;

const assumed = (descriptor) => ({ ...descriptor, assumed: true });
const ON = { type: 'boolean' };
const BRIGHTNESS = { type: 'number', min: 1, max: 100, unit: '%' };
const KELVIN_RANGE = { type: 'number', ...KELVIN, unit: 'K' };
const COLOR = { type: 'color' };

const PART_CAPABILITIES = {
  ripple: {
    on: assumed(ON),
    brightness: assumed(BRIGHTNESS),
    kelvin: assumed(KELVIN_RANGE),
    color: assumed(COLOR),
    speed: assumed({ type: 'number', min: 0, max: 100, unit: '%' }),
  },
  ring: {
    on: assumed(ON),
    brightness: assumed(BRIGHTNESS),
    kelvin: assumed(KELVIN_RANGE),
    color: assumed(COLOR),
    gradient: assumed({ type: 'list', of: COLOR, min: 2, max: RING_SEGMENTS }),
  },
  lower: {
    on: assumed(ON),
    brightness: assumed(BRIGHTNESS),
    kelvin: assumed(KELVIN_RANGE),
    color: assumed({ ...COLOR, access: 'r' }),
  },
};

const PART_TITLES = { ripple: 'ripple', ring: 'ring', lower: 'lower light' };

/**
 * Models with a part table, by SKU. Any other model is one light with the documented commands.
 * `name` is what a new lamp is called at first sight.
 */
const MODELS = { H60B0: { name: 'Floor lamp', parts: true } };

/** Whether this model is driven part by part through ptReal. */
export const hasParts = (sku) => Boolean(MODELS[sku]?.parts);

/** The lamp loses track of nothing it is never told: these stand until something is set here. */
const NEW_PARTS = {
  ripple: { on: false, brightness: 100, color: '#2f6bff', kelvin: null, speed: 50 },
  ring: { on: true, brightness: 100, color: '#ff7a3d', kelvin: null, gradient: null },
  lower: { on: true, brightness: 100, kelvin: KELVIN.min },
};

/** The record kept for a lamp first seen now: its assumed state until something is set here. */
export function newLamp({ device, sku, ip }) {
  const lamp = { device, sku, ip, on: false, brightness: 100, color: null, kelvin: null, effect: 'none' };
  if (hasParts(sku)) lamp.parts = structuredClone(NEW_PARTS);
  return lamp;
}

export const partId = (device, part) => `${device}/${part}`;

/**
 * The devices a lamp is served as: the lamp, then its parts (the hub needs the parent first).
 * @returns {import('../driver.js').DriverDevice[]}
 */
export function sightings(lamp, reachable) {
  const name = MODELS[lamp.sku]?.name ?? `Govee ${lamp.sku}`;
  const base = { kind: 'light', reachable, fades: { color: false, gradient: false } };
  const capabilities = {
    on: ON,
    brightness: BRIGHTNESS,
    kelvin: assumed(KELVIN_RANGE),
    color: assumed(COLOR),
  };
  if (hasParts(lamp.sku))
    capabilities.effect = assumed({ type: 'enum', values: ['none', ...Object.keys(SCENES)] });
  const state = { on: lamp.on, brightness: lamp.brightness, kelvin: lamp.kelvin, color: lamp.color };
  if (capabilities.effect) state.effect = lamp.effect;
  const devices = [
    { ...base, nativeId: lamp.device, address: `govee:${lamp.device}`, name, capabilities, state },
  ];
  for (const part of hasParts(lamp.sku) ? PART_NAMES : []) {
    const held = lamp.parts[part];
    const partState = { on: held.on, brightness: held.brightness, kelvin: held.kelvin };
    partState.color = part === 'lower' ? kelvinToHex(held.kelvin) : held.color;
    if (part === 'ripple') partState.speed = held.speed;
    if (part === 'ring') partState.gradient = held.gradient;
    devices.push({
      ...base,
      nativeId: partId(lamp.device, part),
      address: `govee:${partId(lamp.device, part)}`,
      parent: lamp.device,
      name: `${name} ${PART_TITLES[part]}`,
      capabilities: PART_CAPABILITIES[part],
      state: partState,
    });
  }
  return devices;
}

/**
 * A gradient as one colour per ring position: a shorter list is stretched, each colour taking an
 * equal run of segments.
 */
export function resample(colors) {
  return Array.from(
    { length: RING_SEGMENTS },
    (_, j) => colors[Math.floor((j * colors.length) / RING_SEGMENTS)],
  );
}

/** Gradient positions as segments: the colour for segment n (1-8) at index n - 1. */
export function bySegment(colors) {
  const segments = new Array(RING_SEGMENTS);
  RING_SEGMENT_ORDER.forEach((segment, j) => (segments[segment - 1] = colors[j]));
  return segments;
}
