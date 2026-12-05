// Translates between the Hue bridge's v1 lights and the neutral device shape.
// Hue units: bri 1-254, hue 0-65535, sat 0-254, ct in mireds (1,000,000 / kelvin).

import { clamp, hexToHsv, hsvToHex, kelvinToHex, xyToHex } from '../../color.js';

const MAX_BRI = 254;
const MAX_HUE = 65535;
const MAX_SAT = 254;
/** The range of Hue's white ambiance bulbs, for a light that does not say its own. */
const DEFAULT_MIREDS = { min: 153, max: 500 };
/** What a white light that cannot change temperature looks like, as a swatch. */
const FIXED_WHITE_KELVIN = 2700;
/** Fade time when none is asked for, in tenths of a second: feels instant, looks smooth. */
const DEFAULT_TRANSITION_TIME = 2;
const MS_PER_TRANSITION_STEP = 100;

const miredsToKelvin = (mireds) => Math.round(1e6 / mireds);

/**
 * What a v1 light can do and how it is now, in neutral units.
 * @param {object} light as the bridge's GET /lights lists it
 * @returns {Pick<import('../driver.js').DriverDevice, 'kind' | 'capabilities' | 'state'>}
 */
export function describeLight(light) {
  const hue = light.state ?? {};
  const capabilities = { on: { type: 'boolean' } };
  const state = { on: Boolean(hue.on) };
  const dims = 'bri' in hue;
  const kind = !dims || /plug/i.test(light.type ?? '') ? 'plug' : 'light';
  if (kind === 'plug') return { kind, capabilities, state };

  capabilities.brightness = { type: 'number', min: 1, max: 100, unit: '%' };
  state.brightness = clamp(Math.round((hue.bri / MAX_BRI) * 100), 1, 100);

  const mireds = { ...DEFAULT_MIREDS, ...light.capabilities?.control?.ct };
  const range = { min: Math.ceil(1e6 / mireds.max), max: Math.floor(1e6 / mireds.min) };
  if ('ct' in hue) {
    capabilities.kelvin = { type: 'number', ...range, unit: 'K' };
    state.kelvin =
      hue.colormode === 'ct' && hue.ct ? clamp(miredsToKelvin(hue.ct), range.min, range.max) : null;
  }

  const colours = 'hue' in hue || 'xy' in hue;
  capabilities.color = colours ? { type: 'color' } : { type: 'color', access: 'r' };
  state.color = swatch(hue, state.kelvin);
  return { kind, capabilities, state };
}

function swatch(hue, kelvin) {
  if (hue.colormode === 'hs' && 'hue' in hue) return hsvToHex(hue.hue / MAX_HUE, hue.sat / MAX_SAT, 1);
  if (hue.colormode === 'xy' && hue.xy) return xyToHex(hue.xy[0], hue.xy[1]);
  return kelvinToHex(kelvin ?? FIXED_WHITE_KELVIN);
}

/**
 * The body of a v1 light "state" PUT. Nothing here switches a light on by itself: the engine
 * only sends a brightness or colour to a light that is off together with "on": true.
 * @param {import('../../change.js').Change} change already fitted to the light
 */
export function toHueState(change) {
  const state = {
    transitiontime:
      change.transitionMs === undefined
        ? DEFAULT_TRANSITION_TIME
        : Math.round(change.transitionMs / MS_PER_TRANSITION_STEP),
  };
  if (change.on !== undefined) state.on = change.on;
  if (change.brightness !== undefined) {
    state.bri = clamp(Math.round((change.brightness / 100) * MAX_BRI), 1, MAX_BRI);
  }
  if (change.color !== undefined) {
    const { h, s } = hexToHsv(change.color);
    state.hue = Math.round(h * MAX_HUE);
    state.sat = Math.round(s * MAX_SAT);
  }
  if (change.kelvin !== undefined) {
    state.ct = clamp(Math.round(1e6 / change.kelvin), DEFAULT_MIREDS.min, DEFAULT_MIREDS.max);
  }
  return state;
}

/**
 * Each light's hardware key, from its v1 `uniqueid` ("00:17:88:01:00:bd:c7:b9-0b"): the first eight
 * bytes as 16 hex. Lights that share them (one fitting, several lights) get "/1", "/2"... in order of
 * light number, so v2 ids, or the Zigbee stick, can find the same lights again later.
 * @param {Record<string, object>} lights as GET /lights lists them
 * @returns {Map<string, string | null>} light number -> address
 */
export function addresses(lights) {
  const byKey = new Map();
  const numbers = Object.keys(lights).sort((a, b) => Number(a) - Number(b));
  for (const number of numbers) {
    const hex = String(lights[number]?.uniqueid ?? '')
      .split('-')[0]
      .replaceAll(':', '')
      .toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(hex)) continue;
    byKey.set(hex, [...(byKey.get(hex) ?? []), number]);
  }
  const result = new Map(numbers.map((number) => [number, null]));
  for (const [hex, sharing] of byKey) {
    sharing.forEach((number, i) => {
      result.set(number, sharing.length === 1 ? `zigbee:${hex}` : `zigbee:${hex}/${i + 1}`);
    });
  }
  return result;
}
