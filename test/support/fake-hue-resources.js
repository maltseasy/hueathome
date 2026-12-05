// Builds the v2 resources a Hue bridge lists, from short descriptions of lights and rooms, in the
// shapes a real bridge (BSB002, API 1.78) answers GET /clip/v2/resource with.

/**
 * A resource id as a bridge mints them (a UUID), made from a type and a number so tests can name it.
 * @param {string} type
 * @param {number | string} n
 */
export function resourceId(type, n) {
  const prefix = {
    light: '11111111',
    device: '22222222',
    zigbee_connectivity: '33333333',
    room: '44444444',
    zone: '45454545',
    grouped_light: '55555555',
    bridge_home: '66666666',
    zigbee_device_discovery: '77777777',
    bridge: '88888888',
    entertainment_configuration: '99999999',
  }[type];
  return `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/**
 * A light as tests describe it:
 * @typedef {object} LightSpec
 * @property {string} name
 * @property {'color' | 'ambiance' | 'white' | 'plug'} [kind] what it can show; 'color' by default
 * @property {boolean} [on]
 * @property {number} [brightness] 0-100
 * @property {number | null} [mirek] colour temperature, or null while it shows a colour
 * @property {{x: number, y: number}} [xy]
 * @property {boolean} [reachable]
 * @property {{points: Array<{x: number, y: number}>, capable?: number, mode?: string}} [gradient]
 * @property {string[]} [effects] effect values besides no_effect
 * @property {string} [effect] the effect running
 * @property {'v2' | 'v1' | 'both'} [effectsShape] which effects objects it lists, as firmware differs
 * @property {number} [sharesDeviceWith] the number of a light whose fitting this one is part of
 * @property {string} [archetype]
 */

const MIREK_SCHEMA = { mirek_minimum: 153, mirek_maximum: 500 };
const GRADIENT_MODES = ['interpolated_palette', 'interpolated_palette_mirrored', 'random_pixelated'];

/** @param {number} n light number @param {LightSpec} spec */
export function lightResources(n, spec) {
  const kind = spec.kind ?? 'color';
  const owner = spec.sharesDeviceWith ?? n;
  const archetype = spec.archetype ?? (kind === 'plug' ? 'plug' : 'sultan_bulb');
  const light = {
    id: resourceId('light', n),
    id_v1: `/lights/${n}`,
    owner: { rid: resourceId('device', owner), rtype: 'device' },
    metadata: { name: spec.name, archetype, function: 'mixed' },
    on: { on: spec.on ?? false },
    dynamics: { status: 'none', status_values: ['none'], speed: 0, speed_valid: false },
    mode: 'normal',
    type: 'light',
  };
  if (kind !== 'plug') light.dimming = { brightness: spec.brightness ?? 100, min_dim_level: 0.2 };
  if (kind === 'color' || kind === 'ambiance') {
    const mirek = spec.mirek === undefined ? 366 : spec.mirek;
    light.color_temperature = { mirek, mirek_valid: mirek !== null, mirek_schema: { ...MIREK_SCHEMA } };
  }
  if (kind === 'color') {
    const xy = spec.xy ?? { x: 0.4573, y: 0.41 };
    light.color = { xy, gamut_type: 'C', gamut: {} };
  }
  if (spec.gradient) {
    light.gradient = {
      points: spec.gradient.points.map((xy) => ({ color: { xy } })),
      points_capable: spec.gradient.capable ?? 5,
      mode: spec.gradient.mode ?? GRADIENT_MODES[0],
      mode_values: GRADIENT_MODES,
      pixel_count: 24,
    };
  }
  if (spec.effects) {
    const values = ['no_effect', ...spec.effects];
    const effect = spec.effect ?? 'no_effect';
    const shape = spec.effectsShape ?? 'both';
    if (shape !== 'v1') {
      light.effects_v2 = {
        action: { effect_values: values },
        status: { effect, effect_values: values },
      };
    }
    if (shape !== 'v2') light.effects = { status: effect, status_values: values, effect_values: values };
  }

  const connectivity = {
    id: resourceId('zigbee_connectivity', owner),
    owner: { rid: resourceId('device', owner), rtype: 'device' },
    status: spec.reachable === false ? 'connectivity_issue' : 'connected',
    mac_address: `00:17:88:01:00:00:00:${owner.toString(16).padStart(2, '0')}`,
    type: 'zigbee_connectivity',
  };
  const device = {
    id: resourceId('device', owner),
    id_v1: `/lights/${owner}`,
    product_data: { product_archetype: archetype, model_id: 'LCA001', manufacturer_name: 'Signify' },
    metadata: { name: spec.name, archetype },
    services: [
      { rid: light.id, rtype: 'light' },
      { rid: connectivity.id, rtype: 'zigbee_connectivity' },
    ],
    type: 'device',
  };
  return { light, device, connectivity };
}

/**
 * A room or zone with its grouped_light. A room's children are devices and a zone's are lights, as
 * on a real bridge; one with nothing in it has no grouped_light at all.
 */
export function groupResources(type, n, { name, lights }, deviceOf) {
  const children =
    type === 'room'
      ? [...new Set(lights.map(deviceOf))].map((rid) => ({ rid, rtype: 'device' }))
      : lights.map((number) => ({ rid: resourceId('light', number), rtype: 'light' }));
  const group = {
    id: resourceId(type, n),
    children,
    services: [],
    metadata: { name, archetype: 'living_room' },
    type,
  };
  if (children.length === 0) return [group];
  const grouped = {
    id: resourceId('grouped_light', `${type === 'room' ? 1 : 2}${String(n).padStart(4, '0')}`),
    owner: { rid: group.id, rtype: type },
    on: { on: false },
    type: 'grouped_light',
  };
  group.services.push({ rid: grouped.id, rtype: 'grouped_light' });
  return [group, grouped];
}

/** What every bridge lists besides lights and rooms: itself, its home, device discovery, and things to ignore. */
export function bridgeResources(bridgeId) {
  const home = {
    id: resourceId('bridge_home', 1),
    children: [],
    services: [{ rid: resourceId('grouped_light', 0), rtype: 'grouped_light' }],
    type: 'bridge_home',
  };
  return [
    { id: resourceId('bridge', 1), bridge_id: bridgeId.toLowerCase(), type: 'bridge' },
    home,
    {
      id: resourceId('grouped_light', 0),
      owner: { rid: home.id, rtype: 'bridge_home' },
      on: { on: false },
      type: 'grouped_light',
    },
    {
      id: resourceId('zigbee_device_discovery', 1),
      status: 'ready',
      action: { action_type_values: ['search'] },
      type: 'zigbee_device_discovery',
    },
    {
      id: resourceId('entertainment_configuration', 1),
      name: 'TV area',
      type: 'entertainment_configuration',
    },
  ];
}

/** Deep-merges an update into a resource, as an event or a command changes it. */
export function merge(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && target[key]) merge(target[key], value);
    else target[key] = value;
  }
  return target;
}
