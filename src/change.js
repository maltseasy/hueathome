import { ValidationError } from './errors.js';

/**
 * A requested change to a device or group. Every field is optional, at least one is required.
 * @typedef {object} Change
 * @property {boolean} [on]
 * @property {number} [brightness] 0-100 (0 turns the light off)
 * @property {string} [color] "#rrggbb"
 * @property {number} [kelvin] colour temperature, 1000-10000
 */

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Validates untrusted input and returns a clean Change, so drivers never see bad values.
 * @returns {Change}
 */
export function parseChange(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Expected a JSON object describing the change');
  }
  const change = {};

  if ('on' in input) {
    if (typeof input.on !== 'boolean') throw new ValidationError('"on" must be true or false');
    change.on = input.on;
  }
  if ('brightness' in input) {
    change.brightness = numberInRange(input.brightness, 'brightness', 0, 100);
  }
  if ('color' in input) {
    if (typeof input.color !== 'string' || !HEX_COLOR.test(input.color)) {
      throw new ValidationError('"color" must look like #rrggbb');
    }
    change.color = input.color.toLowerCase();
  }
  if ('kelvin' in input) {
    change.kelvin = numberInRange(input.kelvin, 'kelvin', 1000, 10000);
  }

  if (Object.keys(change).length === 0) {
    throw new ValidationError('Nothing to change: send at least one of on, brightness, color, kelvin');
  }
  return change;
}

function numberInRange(value, name, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new ValidationError(`"${name}" must be a number from ${min} to ${max}`);
  }
  return value;
}
