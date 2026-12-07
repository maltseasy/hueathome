/** The group id that means every light without a parent (never a plug); not a stored group. */
export const ALL = 'all';

const writable = (descriptor) => Boolean(descriptor) && descriptor.access !== 'r';

/**
 * The devices a group reaches now, in the group's order; undefined if there is no such group.
 * @param {string} groupId a group id or "all"
 * @param {{store: import('./store.js').Store, hub: import('./device-hub.js').DeviceHub}} where
 */
export function groupMembers(groupId, { store, hub }) {
  if (groupId === ALL) return hub.devices().filter((d) => d.kind === 'light' && !d.parent);
  const group = store.get('groups', groupId);
  return group?.deviceIds.map((id) => hub.device(id)).filter(Boolean);
}

/**
 * Takes devices that are gone out of every group and scene that named them.
 * @param {import('./store.js').Store} store
 * @param {string[]} gone device ids
 */
export function forgetDevices(store, gone) {
  for (const group of store.list('groups')) {
    if (!group.deviceIds.some((member) => gone.includes(member))) continue;
    store.put('groups', { ...group, deviceIds: group.deviceIds.filter((m) => !gone.includes(m)) });
  }
  for (const scene of store.list('scenes')) {
    if (!Object.keys(scene.states).some((member) => gone.includes(member))) continue;
    const states = Object.fromEntries(Object.entries(scene.states).filter(([m]) => !gone.includes(m)));
    store.put('scenes', { ...scene, states });
  }
}

/**
 * A scene's states captured from lights as they are now: the members and their parts. A light
 * that is off is `{"on": false}`; one that is on keeps its brightness, speed and the one colour
 * source it shows. An unreachable light keeps what `previous` held for it, so a bulb switched off
 * at the wall does not drop out of a scene captured again.
 * @param {object[]} members as served
 * @param {(id: string) => object[]} partsOf
 * @param {Record<string, object>} [previous] the scene's states before
 */
export function captureStates(members, partsOf, previous = {}) {
  const states = {};
  const keep = (device) => {
    if (!device.reachable) {
      if (previous[device.id]) states[device.id] = previous[device.id];
      return null;
    }
    states[device.id] = capture(device);
    return states[device.id];
  };
  for (const device of members) {
    const state = keep(device);
    // A lamp that is off or runs an effect shows nothing of its parts.
    const partsShow = state ? state.on === true && state.effect === undefined : previous[device.id]?.on;
    if (partsShow) for (const part of partsOf(device.id)) keep(part);
  }
  return states;
}

/** One device's state: on, brightness, speed, and the first colour source that applies. */
function capture(device) {
  const { capabilities: caps, state } = device;
  if (state.on !== true) return { on: false };
  const captured = { on: true };
  if (writable(caps.brightness) && typeof state.brightness === 'number')
    captured.brightness = state.brightness;
  if (writable(caps.speed) && typeof state.speed === 'number') captured.speed = state.speed;
  if (writable(caps.loop) && state.loop) {
    captured.loop = { ...state.loop };
  } else if (writable(caps.effect) && state.effect && state.effect !== 'none') {
    captured.effect = state.effect;
  } else if (writable(caps.gradient) && Array.isArray(state.gradient)) {
    captured.gradient = [...state.gradient];
    if (writable(caps.gradientStyle) && state.gradientStyle) captured.gradientStyle = state.gradientStyle;
  } else if (writable(caps.kelvin) && typeof state.kelvin === 'number') {
    captured.kelvin = state.kelvin;
  } else if (writable(caps.color) && state.color) {
    captured.color = state.color;
  }
  return captured;
}

/**
 * The order a scene is recalled in: lamps before their parts, and among one lamp's parts those the
 * scene switches off first, so lighting the others never meets a lamp's limit on lit parts.
 * @param {Record<string, object>} states
 * @param {(id: string) => object | undefined} findDevice
 * @returns {Array<[string, object]>}
 */
export function recallOrder(states, findDevice) {
  const entries = Object.entries(states).filter(([id]) => findDevice(id));
  const isPart = ([id]) => Boolean(findDevice(id).parent);
  const tops = entries.filter((entry) => !isPart(entry));
  const parts = entries.filter(isPart);
  return [...tops, ...parts.filter(([, s]) => s.on === false), ...parts.filter(([, s]) => s.on !== false)];
}
