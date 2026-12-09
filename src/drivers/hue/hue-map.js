// Translates between the Hue bridge's v2 resources and the neutral device shape.
// Hue units: dimming 0-100 (a float), colour temperature in mirek, colour as CIE xy.

import { clamp, hexToXy, kelvinToHex, kelvinToMirek, mirekToKelvin, xyToHex } from '../../color.js';

/** What a white light that cannot change temperature looks like, as a swatch. */
const FIXED_WHITE_KELVIN = 2700;
/** Fade time when none is asked for: feels instant, looks smooth. As v1 did. */
const DEFAULT_DURATION_MS = 200;
/**
 * Whether a gradient lamp fades between two gradients by itself. Signify does not say it does, so
 * the server is told it does not and will step long gradient fades itself.
 */
const GRADIENT_FADES = false;
/** Resource ids are UUIDs. Anything else is not used in a path, so a strange id cannot leave /light/. */
const RESOURCE_ID = /^[0-9a-z-]{1,64}$/i;
const GRADIENT_STYLES = {
  interpolated_palette: 'blend',
  interpolated_palette_mirrored: 'mirror',
  random_pixelated: 'scatter',
  segmented_palette: 'segments',
};
const NO_EFFECT = 'no_effect';
/** What a bridge room command can carry: grouped_light takes these and nothing else of a Change. */
const GROUP_KEYS = new Set(['on', 'brightness', 'kelvin', 'color', 'transitionMs']);

export const isResourceId = (id) => typeof id === 'string' && RESOURCE_ID.test(id);

/** The resources of one type, among those of a bridge (id -> resource). */
export const ofType = (resources, type) => [...resources.values()].filter((r) => r.type === type);

/**
 * Every light as a DriverDevice.
 * @param {Map<string, object>} resources the bridge's resources by id
 * @returns {import('../driver.js').DriverDevice[]}
 */
export function describeLights(resources) {
  return ofType(resources, 'light')
    .filter((light) => isResourceId(light.id))
    .map((light) => describeLight(light, resources));
}

/** One light, with its owning device and that device's Zigbee connection. */
export function describeLight(light, resources) {
  const device = resources.get(light.owner?.rid) ?? {};
  const services = device.services ?? [];
  const connectivity = resources.get(services.find((s) => s.rtype === 'zigbee_connectivity')?.rid);
  const archetype = device.product_data?.product_archetype ?? light.metadata?.archetype ?? '';
  return {
    nativeId: light.id,
    address: address(connectivity?.mac_address, services, light.id),
    name: nameOf(device.metadata?.name ?? light.metadata?.name, light),
    kind: !light.dimming || /plug/.test(archetype) ? 'plug' : 'light',
    parent: null,
    reachable: connectivity ? connectivity.status === 'connected' : true,
    fades: { color: true, gradient: GRADIENT_FADES },
    ...capabilitiesAndState(light),
  };
}

/** The name a light gives itself; without one, "Light" and its v1 number, as the Hue app shows it. */
function nameOf(name, light) {
  if (typeof name === 'number' || (typeof name === 'string' && name.trim())) return String(name);
  const number = /^\/lights\/(\d+)$/.exec(light.id_v1 ?? '')?.[1];
  return number ? `Light ${number}` : '';
}

/**
 * The hardware key: "zigbee:" and the MAC as 16 hex, plus "/<n>" when the fitting has several
 * lights, n being the light's place among them from 1. v1 addresses were made the same way.
 */
function address(mac, services, lightId) {
  // Some firmware adds the endpoint to the address ("...:77-0b"), which is no part of it.
  const hex = String(mac ?? '')
    .replace(/-.*$/, '')
    .replaceAll(':', '')
    .toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(hex)) return null;
  const lights = services.filter((s) => s.rtype === 'light').map((s) => s.rid);
  return lights.length > 1 ? `zigbee:${hex}/${lights.indexOf(lightId) + 1}` : `zigbee:${hex}`;
}

function capabilitiesAndState(light) {
  const capabilities = { on: { type: 'boolean' } };
  const state = { on: light.on?.on === true };
  if (!light.dimming) return { capabilities, state };

  capabilities.brightness = { type: 'number', min: 1, max: 100, unit: '%' };
  state.brightness = clamp(Math.round(light.dimming.brightness ?? 100), 1, 100);

  const temperature = light.color_temperature;
  if (temperature?.mirek_schema) {
    const { mirek_minimum: least, mirek_maximum: most } = temperature.mirek_schema;
    const range = { min: Math.ceil(1e6 / most), max: Math.floor(1e6 / least) };
    capabilities.kelvin = { type: 'number', ...range, unit: 'K' };
    state.kelvin =
      temperature.mirek_valid && temperature.mirek
        ? clamp(mirekToKelvin(temperature.mirek), range.min, range.max)
        : null;
  }

  const xy = light.color?.xy;
  capabilities.color = xy ? { type: 'color' } : { type: 'color', access: 'r' };
  state.color = state.kelvin || !xy ? kelvinToHex(state.kelvin ?? FIXED_WHITE_KELVIN) : xyToHex(xy.x, xy.y);

  if (light.gradient) {
    const { points = [], points_capable: capable = 5, mode, mode_values: modes = [] } = light.gradient;
    capabilities.gradient = { type: 'list', of: { type: 'color' }, min: 2, max: clamp(capable, 2, 5) };
    state.gradient = points.length ? points.map(({ color }) => xyToHex(color.xy.x, color.xy.y)) : null;
    const styles = modes.map((m) => GRADIENT_STYLES[m]).filter(Boolean);
    if (styles.length) {
      capabilities.gradientStyle = { type: 'enum', values: styles };
      state.gradientStyle = GRADIENT_STYLES[mode] ?? null;
    }
  }

  const effects = effectValues(light);
  if (effects.length > 1) {
    capabilities.effect = { type: 'enum', values: effects };
    const running = neutralEffect(currentEffect(light));
    state.effect = effects.includes(running) ? running : 'none';
  }
  return { capabilities, state };
}

/** Lamp effects, from effects_v2 where the firmware has it, else the older effects object. */
function effectValues(light) {
  const values = light.effects_v2?.action?.effect_values ?? light.effects?.effect_values ?? [];
  return [...new Set(['none', ...values.map(neutralEffect)])];
}

const currentEffect = (light) => light.effects_v2?.status?.effect ?? light.effects?.status ?? NO_EFFECT;
const neutralEffect = (value) => (value === NO_EFFECT ? 'none' : value);

/**
 * The body of PUT /clip/v2/resource/light/{id}: only the keys in the Change. Nothing here switches
 * a light on by itself: the engine sends a brightness or colour to a light that is off only with "on".
 * @param {import('../../change.js').Change} change already fitted to the light
 * @param {object} light the light as last read, for its ranges and the effect it runs
 */
export function lightBody(change, light) {
  const body = groupBody(change, light.color_temperature?.mirek_schema);
  if (change.gradient !== undefined || change.gradientStyle !== undefined) {
    body.gradient = {};
    if (change.gradient)
      body.gradient.points = change.gradient.map((hex) => ({ color: { xy: hexToXy(hex) } }));
    if (change.gradientStyle) {
      body.gradient.mode = Object.keys(GRADIENT_STYLES).find(
        (m) => GRADIENT_STYLES[m] === change.gradientStyle,
      );
    }
  }
  // A colour sent while an effect runs would not show: the effect is ended with it.
  const newColour = ['color', 'kelvin', 'gradient'].some((key) => change[key] !== undefined);
  let effect = change.effect === undefined ? undefined : change.effect === 'none' ? NO_EFFECT : change.effect;
  if (effect === undefined && newColour && currentEffect(light) !== NO_EFFECT) effect = NO_EFFECT;
  if (effect !== undefined) {
    if (light.effects_v2) body.effects_v2 = { action: { effect } };
    else body.effects = { effect };
  }
  return body;
}

/** Whether a Change can go to a bridge room as one grouped_light command. */
export const fitsGroup = (change) => Object.keys(change).every((key) => GROUP_KEYS.has(key));

/**
 * The body of a grouped_light command, and the part of a light's body it shares.
 * @param {{mirek_minimum: number, mirek_maximum: number}} [schema] the light's mirek range
 */
export function groupBody(change, schema = { mirek_minimum: 153, mirek_maximum: 500 }) {
  const body = { dynamics: { duration: change.transitionMs ?? DEFAULT_DURATION_MS } };
  if (change.on !== undefined) body.on = { on: change.on };
  if (change.brightness !== undefined) body.dimming = { brightness: change.brightness };
  if (change.kelvin !== undefined) {
    const mirek = clamp(kelvinToMirek(change.kelvin), schema.mirek_minimum, schema.mirek_maximum);
    body.color_temperature = { mirek };
  }
  if (change.color !== undefined) body.color = { xy: hexToXy(change.color) };
  return body;
}

/**
 * Bridge rooms and zones with the lights they hold and the grouped_light that reaches them. A room
 * lists devices and a zone lists lights; a room with nothing in it has no grouped_light.
 * @returns {Array<{name: string, type: 'room' | 'zone', nativeIds: string[], groupedLight: string | null}>}
 */
export function groups(resources) {
  return [...ofType(resources, 'room'), ...ofType(resources, 'zone')].map((group) => ({
    name: String(group.metadata?.name ?? ''),
    type: group.type,
    nativeIds: (Array.isArray(group.children) ? group.children : []).flatMap((c) => lightsOf(c, resources)),
    groupedLight: groupedLightOf(group),
  }));
}

/** The grouped_light that reaches every light of the bridge, and those lights. */
export function wholeBridge(resources) {
  const home = ofType(resources, 'bridge_home')[0];
  return {
    groupedLight: home ? groupedLightOf(home) : null,
    nativeIds: ofType(resources, 'light').map((light) => light.id),
  };
}

function lightsOf(child, resources) {
  if (!child) return [];
  if (child.rtype === 'light') return resources.has(child.rid) ? [child.rid] : [];
  if (child.rtype !== 'device') return [];
  const services = resources.get(child.rid)?.services ?? [];
  return services.filter((s) => s.rtype === 'light' && resources.has(s.rid)).map((s) => s.rid);
}

function groupedLightOf(group) {
  const rid = (group.services ?? []).find((s) => s.rtype === 'grouped_light')?.rid;
  return isResourceId(rid) ? rid : null;
}

/**
 * The lights whose report a changed resource alters: a light itself, a device's lights, the lights
 * of the device a Zigbee connection belongs to.
 */
export function lightsAffected(resource, resources) {
  if (resource.type === 'light') return [resource.id];
  const deviceId = resource.type === 'device' ? resource.id : resource.owner?.rid;
  if (resource.type !== 'device' && resource.type !== 'zigbee_connectivity') return [];
  const services = resources.get(deviceId)?.services ?? [];
  return services.filter((s) => s.rtype === 'light').map((s) => s.rid);
}
