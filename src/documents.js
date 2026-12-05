import { parseChange } from './change.js';
import { ValidationError } from './errors.js';

/** Longest name a Hue bridge stores; short enough to suit other brands and fit on a tile. */
export const MAX_NAME_LENGTH = 32;
/** ESC, NUL, bell and the like: never part of a real name, and they act on a terminal that prints one. */
const CONTROL_CHARACTER = /\p{Cc}/u;
const GROUP_TYPES = ['room', 'zone'];
/** Two decimals is about a kilometre: sun times move by seconds, and the house's exact place is never kept. */
const COORDINATE_DECIMALS = 2;
const MIN_AWAY_DELAY_MS = 60_000;
const MAX_AWAY_DELAY_MS = 1_800_000;

/**
 * A clean name from untrusted input: spaces tidied, 1 to 32 characters, no control characters.
 * @param {unknown} value
 * @param {string} [field]
 */
export function parseName(value, field = 'name') {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new ValidationError('"name" must be some text', { field });
  if (CONTROL_CHARACTER.test(name)) {
    throw new ValidationError('"name" must not contain control characters', { field });
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new ValidationError(`"name" must be ${MAX_NAME_LENGTH} characters or fewer`, { field });
  }
  return name;
}

/**
 * A name a device gave itself, made fit to keep: the same rules, but never refused.
 * @param {unknown} value
 * @param {string} fallback used when nothing usable is left
 */
export function tidyName(value, fallback) {
  const name = String(value ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return [...(name || fallback)].slice(0, MAX_NAME_LENGTH).join('').trim() || fallback;
}

/** Refuses anything but a JSON object with only these keys; a read-only key is named as such. */
function checkFields(input, writable, readOnly = ['id']) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Expected a JSON object');
  }
  for (const key of Object.keys(input)) {
    if (readOnly.includes(key)) throw new ValidationError(`"${key}" can only be read`, { field: key });
    if (!writable.includes(key)) throw new ValidationError(`"${key}" is not a field here`, { field: key });
  }
}

/** PATCH /devices/{id}: only the name is a person's to change. */
export function parseDevicePatch(input) {
  checkFields(input, ['name'], ['id', 'kind', 'integration', 'parent', 'reachable', 'capabilities', 'state']);
  return { name: parseName(input.name) };
}

/**
 * A whole group, after a PATCH has been merged in.
 * @param {object} doc
 * @param {(id: string) => object | undefined} findDevice
 */
export function parseGroup(doc, findDevice) {
  checkFields(doc, ['id', 'name', 'type', 'deviceIds'], []);
  if (!GROUP_TYPES.includes(doc.type)) {
    throw new ValidationError('"type" must be room or zone', { field: 'type' });
  }
  if (!Array.isArray(doc.deviceIds)) {
    throw new ValidationError('"deviceIds" must be a list of device ids', { field: 'deviceIds' });
  }
  doc.deviceIds.forEach((id, i) => {
    const device = typeof id === 'string' ? findDevice(id) : undefined;
    if (!device) throw new ValidationError(`There is no device "${id}"`, { field: `deviceIds[${i}]` });
    if (device.parent) {
      throw new ValidationError(`${device.name} is part of a lamp: add the lamp instead`, {
        field: `deviceIds[${i}]`,
      });
    }
  });
  return {
    id: doc.id,
    name: parseName(doc.name),
    type: doc.type,
    deviceIds: [...new Set(doc.deviceIds)],
  };
}

/** Checks a group posted or patched by a client: the server owns `id`. */
export function checkGroupInput(input) {
  checkFields(input, ['name', 'type', 'deviceIds']);
}

/** Checks a scene posted or patched by a client: the server owns `id`. */
export function checkSceneInput(input) {
  checkFields(input, ['name', 'groupId', 'states']);
}

/**
 * A whole scene, after a PATCH has been merged in and any capture done: a name, the group it
 * belongs to ("all" included), and a Change per device. States carry no `transitionMs`: the fade
 * is given when the scene is recalled.
 * @param {object} doc
 * @param {(id: string) => object | undefined} findDevice
 * @param {(id: string) => boolean} groupExists
 */
export function parseScene(doc, findDevice, groupExists) {
  checkFields(doc, ['id', 'name', 'groupId', 'states'], []);
  const name = parseName(doc.name);
  if (typeof doc.groupId !== 'string' || !groupExists(doc.groupId)) {
    throw new ValidationError(`There is no group "${doc.groupId}"`, { field: 'groupId' });
  }
  const { states } = doc;
  if (states === null || typeof states !== 'object' || Array.isArray(states)) {
    throw new ValidationError('"states" must map device ids to changes', { field: 'states' });
  }
  const parsed = {};
  for (const [id, change] of Object.entries(states)) {
    const field = `states.${id}`;
    const device = findDevice(id);
    if (!device) throw new ValidationError(`There is no device "${id}"`, { field });
    if (change && typeof change === 'object' && 'transitionMs' in change) {
      throw new ValidationError('A scene stores no "transitionMs": give it when recalling the scene', {
        field: `${field}.transitionMs`,
      });
    }
    parsed[id] = parseChange(change, device.capabilities, field);
  }
  return { id: doc.id, name, groupId: doc.groupId, states: parsed };
}

/** The home fields a client may write; the rest of `home` is computed. */
export const HOME_WRITABLE = ['latitude', 'longitude', 'timeZone', 'awayDelayMs'];
const HOME_READ_ONLY = ['occupied', 'sunriseAt', 'sunsetAt', 'tailnetUrl', 'version'];

/**
 * PATCH /home, merged onto what is stored. `null` clears the location.
 * @returns {object} the writable settings to store
 */
export function parseHomePatch(stored, input) {
  checkFields(input, HOME_WRITABLE, HOME_READ_ONLY);
  const home = { ...stored, ...input };
  home.latitude = coordinate(home.latitude, 'latitude', 90);
  home.longitude = coordinate(home.longitude, 'longitude', 180);
  if ((home.latitude === null) !== (home.longitude === null)) {
    throw new ValidationError('Give "latitude" and "longitude" together', { field: 'latitude' });
  }
  if (home.timeZone !== undefined && home.timeZone !== null && !isTimeZone(home.timeZone)) {
    throw new ValidationError('"timeZone" must be a time zone such as Europe/London', { field: 'timeZone' });
  }
  if (home.timeZone === null) delete home.timeZone;
  if (home.awayDelayMs !== undefined && home.awayDelayMs !== null) {
    const ms = home.awayDelayMs;
    if (!Number.isInteger(ms) || ms < MIN_AWAY_DELAY_MS || ms > MAX_AWAY_DELAY_MS) {
      throw new ValidationError(
        `"awayDelayMs" must be a whole number from ${MIN_AWAY_DELAY_MS} to ${MAX_AWAY_DELAY_MS}`,
        { field: 'awayDelayMs' },
      );
    }
  }
  if (home.awayDelayMs === null) delete home.awayDelayMs;
  return home;
}

function coordinate(value, name, limit) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new ValidationError(`"${name}" must be a number from -${limit} to ${limit}`, { field: name });
  }
  return Number(value.toFixed(COORDINATE_DECIMALS));
}

function isTimeZone(value) {
  if (typeof value !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
