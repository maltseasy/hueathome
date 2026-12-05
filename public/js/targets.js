import { union } from './controls.js';
import { byName } from './dom.js';

/** A light counts as on only while it is reachable: an unreachable one may still report on. */
export const isLit = (device) => Boolean(device?.reachable && device.state.on);

/** The group id that means every light without a parent (never a plug); see the API. */
export const ALL = 'all';

const mean = (numbers) =>
  numbers.length === 0 ? undefined : Math.round(numbers.reduce((sum, n) => sum + n, 0) / numbers.length);

/**
 * What a group shows, since groups have no state of their own: on when any member is on, the mean
 * brightness of the members that are on (of every member while none is), the colour or white
 * of the first member that is on, and the loop of the first that plays one.
 */
function groupState(members) {
  const lit = members.filter(isLit);
  const source = lit.length > 0 ? lit : members;
  const first = source.find((device) => device.state.color || device.state.kelvin) ?? source[0];
  const levels = source.map((device) => device.state.brightness).filter((level) => typeof level === 'number');
  return {
    on: lit.length > 0,
    brightness: mean(levels),
    color: first?.state.color ?? null,
    kelvin: first?.state.kelvin ?? null,
    // The loop the room plays: that of the first member playing one.
    loop: source.find((device) => device.state.loop)?.state.loop ?? null,
  };
}

/**
 * @typedef {object} Target what a sheet edits, resolved from a snapshot
 * @property {'device'|'group'} kind
 * @property {string} id
 * @property {string} name
 * @property {object} capabilities a group's are the union of its members'
 * @property {object} state
 * @property {boolean} lit
 * @property {boolean} reachable
 * @property {object[]} members a group's devices, in name order
 * @property {object[]} parts a device's parts, in name order
 * @property {object} [group] the Group document
 */

/**
 * Resolves `{kind, id}` against a state snapshot, or null when it is gone. A part counts as lit
 * only while its lamp is too. `all` is every light without a parent.
 * @returns {Target|null}
 */
export function resolveTarget(state, { kind, id }) {
  const devices = state.devices ?? [];
  if (kind === 'device') {
    const device = devices.find((each) => each.id === id);
    if (!device) return null;
    const parent = device.parent ? devices.find((each) => each.id === device.parent) : null;
    return {
      kind,
      id,
      name: device.name,
      device,
      capabilities: device.capabilities,
      state: device.state,
      lit: isLit(device) && (!parent || isLit(parent)),
      reachable: device.reachable,
      members: [],
      parts: devices.filter((each) => each.parent === id).sort(byName),
    };
  }
  const top = devices.filter((device) => !device.parent);
  let members;
  let group = null;
  if (id === ALL) {
    members = top.filter((device) => device.kind === 'light');
  } else {
    group = state.groups?.find((each) => each.id === id);
    if (!group) return null;
    members = top.filter((device) => group.deviceIds.includes(device.id));
  }
  members.sort(byName);
  const groupStateNow = groupState(members);
  return {
    kind,
    id,
    name: group?.name ?? 'All lights',
    group,
    capabilities: union(members.map((device) => device.capabilities)),
    state: groupStateNow,
    lit: groupStateNow.on,
    reachable: members.some((device) => device.reachable),
    members,
    parts: [],
  };
}
