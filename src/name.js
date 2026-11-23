import { ValidationError } from './errors.js';

/** Longest name a Hue bridge stores; short enough to suit other brands and fit on a tile. */
export const MAX_NAME_LENGTH = 32;

/**
 * Validates untrusted input for a rename and returns the clean name.
 * @param {unknown} input expected to be `{ name: string }`
 * @returns {string}
 */
export function parseName(input) {
  const name = typeof input?.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new ValidationError('"name" must be some text');
  if (name.length > MAX_NAME_LENGTH) {
    throw new ValidationError(`"name" must be ${MAX_NAME_LENGTH} characters or fewer`);
  }
  return name;
}
