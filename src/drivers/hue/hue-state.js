// Translates between the Hue bridge's light state and the app's brand-neutral shapes.
// Hue units: bri 1-254, hue 0-65535, sat 0-254, ct in mireds (1,000,000 / kelvin).

import { clamp, hexToHsv, hsvToHex, kelvinToHex, xyToHex } from '../../color.js';

const MAX_BRI = 254;
const MAX_HUE = 65535;
const MAX_SAT = 254;
const MIN_MIREDS = 153;
const MAX_MIREDS = 500;
const DEFAULT_COLOR = '#ffd9a0';
/** Fade time for every change, in tenths of a second. Short enough to feel instant, long enough to look smooth. */
const TRANSITION_TIME = 2;

const miredsToKelvin = (mireds) => Math.round(1e6 / mireds);

/**
 * @param {object} state a Hue light "state" or group "action" object
 * @returns {Pick<import('../driver.js').Device, 'on'|'capabilities'|'brightness'|'kelvin'|'color'>}
 */
export function fromHueState(state) {
  const result = { on: Boolean(state.on), capabilities: [], color: DEFAULT_COLOR };

  if ('bri' in state) {
    result.capabilities.push('brightness');
    result.brightness = Math.max(1, Math.round((state.bri / MAX_BRI) * 100));
  }
  if ('ct' in state) {
    result.capabilities.push('kelvin');
    result.kelvin = state.ct ? miredsToKelvin(state.ct) : null;
  }
  if ('hue' in state || 'xy' in state) {
    result.capabilities.push('color');
  }

  if (state.colormode === 'hs' && 'hue' in state) {
    result.color = hsvToHex(state.hue / MAX_HUE, state.sat / MAX_SAT, 1);
  } else if (state.colormode === 'xy' && state.xy) {
    result.color = xyToHex(state.xy[0], state.xy[1]);
  } else if (state.colormode === 'ct' && state.ct) {
    result.color = kelvinToHex(miredsToKelvin(state.ct));
  }
  return result;
}

/**
 * @param {import('../../change.js').Change} change already validated
 * @returns {object} body for a Hue "state" or "action" PUT
 */
export function toHueState(change) {
  const state = { transitiontime: TRANSITION_TIME };

  // The bridge rejects brightness/colour changes on a light that is off, so those turn it on.
  if (change.brightness !== undefined) {
    if (change.brightness === 0) {
      state.on = false;
    } else {
      state.on = true;
      state.bri = clamp(Math.round((change.brightness / 100) * MAX_BRI), 1, MAX_BRI);
    }
  }
  if (change.color !== undefined) {
    const { h, s } = hexToHsv(change.color);
    state.on = true;
    state.hue = Math.round(h * MAX_HUE);
    state.sat = Math.round(s * MAX_SAT);
  }
  if (change.kelvin !== undefined) {
    state.on = true;
    state.ct = clamp(Math.round(1e6 / change.kelvin), MIN_MIREDS, MAX_MIREDS);
  }
  if (change.on !== undefined) {
    state.on = change.on;
  }
  return state;
}
