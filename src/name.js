import { ValidationError } from './errors.js';

/** Longest name a Hue bridge stores; short enough to suit other brands and fit on a tile. */
export const MAX_NAME_LENGTH = 32;
/** ESC, NUL, bell and the like: never part of a real name, and they act on a terminal that prints one. */
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * Validates untrusted input for a rename and returns the clean name.
 * @param {unknown} input expected to be `{ name: string }`
 * @returns {string}
 */
export function parseName(input) {
  const name = typeof input?.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new ValidationError('"name" must be some text');
  if (CONTROL_CHARACTER.test(name)) throw new ValidationError('"name" must not contain control characters');
  if (name.length > MAX_NAME_LENGTH) {
    throw new ValidationError(`"name" must be ${MAX_NAME_LENGTH} characters or fewer`);
  }
  return name;
}
