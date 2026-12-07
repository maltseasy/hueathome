// Pure: the datagrams a Govee lamp takes on its LAN API, and the 20-byte frames inside `ptReal`.

import { kelvinToHex } from '../../color.js';

const FRAME_BYTES = 20;
/** Every frame starts with this byte. */
const HEAD = 0x33;
/** The lamp acts on at most this many frames in one ptReal datagram (one author's tests). */
export const MAX_FRAMES = 12;
/** A part's number in the frames. */
export const PART_CODE = { ripple: 0x01, ring: 0x02, lower: 0x03 };
/** Every segment of the ring: one bit each. */
export const ALL_SEGMENTS = 0xff;

const message = (cmd, data) => ({ msg: { cmd, data } });

/** Asks every lamp on the network (or the one at a given address) to answer with its id and model. */
export const scanMessage = () => message('scan', { account_topic: 'reserve' });
export const statusMessage = () => message('devStatus', {});
export const turnMessage = (on) => message('turn', { value: on ? 1 : 0 });
/** @param {number} percent 1-100 */
export const brightnessMessage = (percent) => message('brightness', { value: percent });

/**
 * The documented whole-lamp colour command, for models without a part table. A non-zero
 * `colorTemInKelvin` wins over the colour, so it is 0 for a colour.
 * @param {{color?: string, kelvin?: number}} colour one of the two
 */
export function colorMessage({ color, kelvin }) {
  const hex = kelvin ? kelvinToHex(kelvin) : color;
  const [r, g, b] = rgb(hex);
  return message('colorwc', { color: { r, g, b }, colorTemInKelvin: kelvin ?? 0 });
}

/**
 * A frame: the head byte, the payload, zero padding, and as last byte the XOR of the 19 before it.
 * @param {number[]} payload at most 18 bytes after the head
 * @returns {Buffer}
 */
export function frame(payload) {
  const bytes = Buffer.alloc(FRAME_BYTES);
  bytes[0] = HEAD;
  Buffer.from(payload).copy(bytes, 1);
  let check = 0;
  for (let i = 0; i < FRAME_BYTES - 1; i++) check ^= bytes[i];
  bytes[FRAME_BYTES - 1] = check;
  return bytes;
}

/**
 * Frames as ptReal datagrams, at most MAX_FRAMES in each, in order.
 * @param {Buffer[]} frames
 */
export function ptRealMessages(frames) {
  const messages = [];
  for (let i = 0; i < frames.length; i += MAX_FRAMES) {
    const command = frames.slice(i, i + MAX_FRAMES).map((bytes) => bytes.toString('base64'));
    messages.push(message('ptReal', { command }));
  }
  return messages;
}

/** Switches the lamp on: the parts that were lit light again. */
export const powerOnFrame = () => frame([0x01, 0x01]);

/** @param {'ripple' | 'ring' | 'lower'} part */
export const partPowerFrame = (part, on) => frame([0x30, PART_CODE[part], on ? 0x01 : 0x00]);

/**
 * A part's colour, or a white for `kelvin` (its swatch as the colour bytes, the kelvin after).
 * The lower light is white only: it takes `kelvin` and nothing else.
 * @param {'ripple' | 'ring' | 'lower'} part
 * @param {{color?: string, kelvin?: number}} colour
 * @param {number} [mask] ring segments, one bit each
 */
export function colourFrame(part, { color, kelvin }, mask = ALL_SEGMENTS) {
  const k = kelvin ? [(kelvin >> 8) & 0xff, kelvin & 0xff] : [0x00, 0x00];
  if (part === 'lower') return frame([0x05, 0x2c, PART_CODE.lower, 0x01, ...k]);
  const colour = [0x05, 0x2c, PART_CODE[part], 0x01, ...rgb(kelvin ? kelvinToHex(kelvin) : color), ...k];
  return frame(part === 'ring' ? [...colour, mask, 0x00] : colour);
}

/** @param {number} percent 1-100 */
export function brightnessFrame(part, percent, mask = ALL_SEGMENTS) {
  const payload = [0x05, 0x2c, PART_CODE[part], 0x02, percent];
  return frame(part === 'ring' ? [...payload, mask, 0x00] : payload);
}

/** The ripple's motor. @param {number} percent 0-100 */
export const speedFrame = (percent) => frame([0x05, 0x2c, PART_CODE.ripple, 0x03, percent]);

/** One of the lamp's built-in scenes, by its id (little-endian). */
export const sceneFrame = (id) => frame([0x05, 0x04, id & 0xff, (id >> 8) & 0xff]);

/**
 * The ring's segments, one colour each: segments that share a colour share a frame through the
 * mask, so eight colours never take more than eight frames.
 * @param {string[]} colors one per segment, the first for segment 1
 */
export function segmentFrames(colors) {
  const masks = new Map();
  colors.forEach((color, i) => masks.set(color, (masks.get(color) ?? 0) | (1 << i)));
  return [...masks].map(([color, mask]) => colourFrame('ring', { color }, mask));
}

/** "#rrggbb" -> [r, g, b] */
function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
