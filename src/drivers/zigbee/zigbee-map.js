// Pure: between the converters' vocabulary (state, brightness 0-254, color_temp in mireds, color as
// CIE xy) and the neutral device shape. Only what is listed here of a device's `exposes` is used.

import { clamp, hexToXy, kelvinToHex, kelvinToMirek, mirekToKelvin, xyToHex } from '../../color.js';

const FULL_BRIGHTNESS = 254;
/** What a light that shows only one white looks like, as a swatch. */
const FIXED_WHITE_KELVIN = 2700;
/** Fade time when none is asked for: feels instant, looks smooth. */
const DEFAULT_TRANSITION_MS = 200;
/** The bit of an expose's access that says the device reports the value. */
const REPORTS = 1;

/**
 * What a device is and can do.
 * @param {object | undefined} definition from the converters; undefined for a model they do not know
 * @param {object} device a herdsman Device
 * @returns {{name: string, kind: 'light' | 'plug' | 'other', capabilities: Record<string, object>, dropped: string[]}}
 *   `dropped` names the exposes that are not used, for the log
 */
export function describe(definition, device) {
  const name = definition?.description ?? device.modelID ?? '';
  const exposes =
    typeof definition?.exposes === 'function' ? definition.exposes(device, {}) : (definition?.exposes ?? []);
  const main = exposes.find(({ type }) => type === 'light') ?? exposes.find(({ type }) => type === 'switch');
  const capabilities = {};
  const used = new Set();
  const take = (feature, key, descriptor) => {
    const found = main?.features.find((each) => each.name === feature);
    if (!found) return;
    used.add(found);
    capabilities[key] = { ...descriptor(found), ...(found.access & REPORTS ? {} : { assumed: true }) };
  };
  take('state', 'on', () => ({ type: 'boolean' }));
  take('brightness', 'brightness', () => ({ type: 'number', min: 1, max: 100, unit: '%' }));
  take('color_temp', 'kelvin', ({ value_min: least, value_max: most }) => ({
    type: 'number',
    min: Math.ceil(1e6 / most),
    max: Math.floor(1e6 / least),
    unit: 'K',
  }));
  take('color_xy', 'color', () => ({ type: 'color' }));
  if (main?.type === 'light' && !capabilities.color) capabilities.color = { type: 'color', access: 'r' };
  const kind = main ? { light: 'light', switch: 'plug' }[main.type] : 'other';
  const dropped = [...exposes.filter((each) => each !== main), ...(main?.features ?? [])]
    .filter((each) => !used.has(each))
    .map((each) => each.name ?? each.type);
  return { name, kind, capabilities, dropped };
}

/** The converters' keys that read everything a device with these capabilities can report. */
export function readKeys(capabilities) {
  const keys = [];
  if (capabilities.on) keys.push('state');
  if (capabilities.brightness) keys.push('brightness');
  if (capabilities.color && capabilities.color.access !== 'r') keys.push('color');
  else if (capabilities.kelvin) keys.push('color_temp');
  return keys;
}

/**
 * A device's neutral state, from the converters' values; what is not known yet is null.
 * @param {Record<string, unknown>} values
 */
export function stateOf(values, capabilities) {
  if (Object.keys(values).length === 0) return {};
  const state = {};
  if (capabilities.on) state.on = values.state === undefined ? null : values.state === 'ON';
  if (capabilities.brightness) {
    state.brightness =
      values.brightness === undefined
        ? null
        : clamp(Math.round((values.brightness / FULL_BRIGHTNESS) * 100), 1, 100);
  }
  const white = values.color_mode ? values.color_mode === 'color_temp' : values.color === undefined;
  const { kelvin, color } = capabilities;
  if (kelvin) {
    const known = white && values.color_temp;
    state.kelvin = known ? clamp(mirekToKelvin(values.color_temp), kelvin.min, kelvin.max) : null;
  }
  if (color) {
    if (state.kelvin) state.color = kelvinToHex(state.kelvin);
    else if (color.access === 'r') state.color = kelvinToHex(FIXED_WHITE_KELVIN);
    else state.color = values.color?.x === undefined ? null : xyToHex(values.color.x, values.color.y);
  }
  return state;
}

/**
 * A Change in the converters' vocabulary. `state: null` with a brightness says to leave power as it
 * is: without it the converters switch the light on.
 * @param {import('../../change.js').Change} change
 */
export function messageFor(change) {
  const message = {};
  const transitionMs = change.transitionMs ?? (change.on === undefined ? DEFAULT_TRANSITION_MS : 0);
  if (transitionMs > 0) message.transition = Math.round(transitionMs / 100) / 10;
  if (change.on === false) return { ...message, state: 'OFF' };
  if (change.on) message.state = 'ON';
  if (change.brightness !== undefined) {
    message.state ??= null;
    message.brightness = Math.max(1, Math.round((change.brightness / 100) * FULL_BRIGHTNESS));
  }
  if (change.kelvin !== undefined) message.color_temp = kelvinToMirek(change.kelvin);
  if (change.color !== undefined) message.color = hexToXy(change.color);
  return message;
}

/** How many commands a Change takes: one converter sends power and brightness, another white and colour. */
export function costOf(change) {
  const { state, brightness, color_temp: mireds, color } = messageFor(change);
  const power = state !== undefined || brightness !== undefined;
  const colour = mireds !== undefined || color !== undefined;
  return Math.max(1, Number(power) + Number(colour));
}
